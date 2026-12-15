// 这个文件测的是同步链路上最容易出事的那一段：**409 之后发生了什么**。
//
// 「绝不静默覆盖」（FR-11.8）不是一句口号，它是一段有分支的代码：vocab 要逐条比
// fsrs.last_review 合并再重推，课程与设置要整体比 updatedAt 决定谁让位。写错任何一支，
// 症状都是「在手机上复习完，回桌面发现进度回退了」—— 而且没有任何报错。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDB, _resetDBForTests } from '@/db';
import { DB_NAME } from '@/db/schema';
import { getAllVocabEntries, putVocabEntry } from '@/db/vocab';
import { DEFAULT_SETTINGS, getSettings, putSettings } from '@/db/meta';
import { getLesson, putLesson } from '@/db/lessons';
import { getQueue } from './queue';
import { getKnownVersion } from './docs';
import type { Lesson, VocabEntry } from '@/types/models';

const getSessionToken = vi.fn<() => Promise<string | undefined>>();
vi.mock('./session', () => ({
  getSessionToken: () => getSessionToken(),
}));

// 变更 69：syncNow 顺带扫一遍待传的音频。上传本身由 audio.test.ts 测，这里只看「调了、不等它」
const uploadPendingAudio = vi.fn<() => Promise<number>>(async () => 0);
vi.mock('./audio', () => ({ uploadPendingAudio: () => uploadPendingAudio() }));

const {
  syncVocabNow,
  syncLessonDeletion,
  drainSyncQueue,
  setSyncHooks,
  scheduleLessonSync,
  cancelScheduledSyncs,
  syncNow,
  pullSyncNow,
  resetPullForTests,
  startSyncAutoRetry,
} = await import('./trigger');
const { getPullActivity, resetPullActivityForTests } = await import('./pullActivity');

function vocab(overrides: Partial<VocabEntry>): VocabEntry {
  return {
    id: 'v1',
    surface: 'Wort',
    hasTimestamp: false,
    suspended: false,
    fsrs: {
      due: 0,
      stability: 0,
      difficulty: 0,
      elapsed_days: 0,
      scheduled_days: 0,
      reps: 0,
      lapses: 0,
      state: 0,
    },
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

function lesson(overrides: Partial<Lesson>): Lesson {
  return {
    id: 'l1',
    title: '本地标题',
    source: { type: 'manual' },
    sentences: [],
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** 依次返回排好的响应；用完之后再有请求就是测试写错了。 */
function respondWith(...responses: Response[]) {
  const queue = [...responses];
  const fetchMock = vi.fn(async () => {
    const next = queue.shift();
    if (!next) throw new Error('没有预备更多响应了');
    return next;
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function bodyOf(fetchMock: ReturnType<typeof respondWith>, callIndex: number): { baseVersion: number | null; body: unknown } {
  const [, init] = fetchMock.mock.calls[callIndex] as unknown as [string, RequestInit];
  return JSON.parse(init.body as string);
}

beforeEach(() => {
  getSessionToken.mockResolvedValue('tok');
  setSyncHooks({});
  resetPullForTests();
  resetPullActivityForTests();
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  const db = await getDB();
  db.close();
  _resetDBForTests();
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve();
  });
});

describe('未登录', () => {
  it('什么都不发，也不排队 —— 一个永远推不出去的队列只会让待推送数无意义地涨', async () => {
    getSessionToken.mockResolvedValue(undefined);
    const fetchMock = respondWith();
    await syncVocabNow();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await getQueue()).toHaveLength(0);
  });
});

describe('vocab 推送', () => {
  it('成功后记下远端版本号，下次推送带着它', async () => {
    await putVocabEntry(vocab({ id: 'v1' }));
    const fetchMock = respondWith(
      jsonResponse(200, { version: 1, updatedAt: 1 }),
      jsonResponse(200, { version: 2, updatedAt: 2 }),
    );

    await syncVocabNow();
    expect(await getKnownVersion('vocab')).toBe(1);
    expect(bodyOf(fetchMock, 0).baseVersion).toBeNull();

    await syncVocabNow();
    expect(bodyOf(fetchMock, 1).baseVersion).toBe(1);
    expect(await getKnownVersion('vocab')).toBe(2);
  });

  it('409 → 按 fsrs.last_review 合并 → 远端赢的条目写回本地 → 用远端版本号重推', async () => {
    // 本地这条从没复习过；远端那条昨天刚复习过 —— 远端应该赢。
    await putVocabEntry(vocab({ id: 'v1', updatedAt: 5 }));
    const remoteEntry = vocab({ id: 'v1', surface: 'Wort', updatedAt: 50 });
    remoteEntry.fsrs = { ...remoteEntry.fsrs, last_review: 999, reps: 3 };

    const fetchMock = respondWith(
      jsonResponse(409, { code: 'conflict', version: 7, body: [remoteEntry] }),
      jsonResponse(200, { version: 8, updatedAt: 9 }),
    );

    await syncVocabNow();

    // 本地被远端那条覆盖了
    const local = await getAllVocabEntries();
    expect(local).toHaveLength(1);
    expect(local[0].fsrs.reps).toBe(3);

    // 重推用的是远端版本号，推的是合并结果
    const second = bodyOf(fetchMock, 1);
    expect(second.baseVersion).toBe(7);
    expect((second.body as VocabEntry[])[0].fsrs.reps).toBe(3);
    expect(await getKnownVersion('vocab')).toBe(8);
  });

  it('409 时本地更新的条目不会被远端旧值盖掉，而且会推上去', async () => {
    const localEntry = vocab({ id: 'v1', updatedAt: 100 });
    localEntry.fsrs = { ...localEntry.fsrs, last_review: 500, reps: 9 };
    await putVocabEntry(localEntry);

    const remoteEntry = vocab({ id: 'v1', updatedAt: 10 });
    remoteEntry.fsrs = { ...remoteEntry.fsrs, last_review: 1, reps: 1 };

    const fetchMock = respondWith(
      jsonResponse(409, { code: 'conflict', version: 3, body: [remoteEntry] }),
      jsonResponse(200, { version: 4, updatedAt: 9 }),
    );

    await syncVocabNow();

    expect((await getAllVocabEntries())[0].fsrs.reps).toBe(9);
    expect((bodyOf(fetchMock, 1).body as VocabEntry[])[0].fsrs.reps).toBe(9);
  });

  it('409 里远端多出来的生词会被并进本地库（另一台设备新加的词）', async () => {
    await putVocabEntry(vocab({ id: 'mine' }));
    const fetchMock = respondWith(
      jsonResponse(409, { code: 'conflict', version: 1, body: [vocab({ id: 'theirs' })] }),
      jsonResponse(200, { version: 2, updatedAt: 9 }),
    );

    const onRemoteDataWritten = vi.fn();
    setSyncHooks({ onRemoteDataWritten });

    await syncVocabNow();

    expect((await getAllVocabEntries()).map((e) => e.id).sort()).toEqual(['mine', 'theirs']);
    expect(onRemoteDataWritten).toHaveBeenCalled();
    expect((bodyOf(fetchMock, 1).body as VocabEntry[]).map((e) => e.id).sort()).toEqual([
      'mine',
      'theirs',
    ]);
  });
});

describe('课程推送', () => {
  it('409 且远端更新 → 接受远端、不再回推', async () => {
    await putLesson(lesson({ id: 'l1', title: '本地标题', updatedAt: 10 }));
    const remote = lesson({ id: 'l1', title: '远端标题', updatedAt: 999 });
    const fetchMock = respondWith(jsonResponse(409, { code: 'conflict', version: 4, body: remote }));

    // 走队列这条路调 pushLesson（scheduleLessonSync 有 30s 去抖，测试里不等它）
    const { enqueuePush } = await import('./queue');
    await enqueuePush('lesson', 'l1');
    await drainSyncQueue();

    expect((await getLesson('l1'))?.title).toBe('远端标题');
    expect(fetchMock).toHaveBeenCalledTimes(1); // 没有第二次 PUT
    expect(await getKnownVersion('lesson:l1')).toBe(4);
  });

  it('409 但本地更新 → 用远端版本号把本地推上去', async () => {
    await putLesson(lesson({ id: 'l1', title: '本地标题', updatedAt: 999 }));
    const remote = lesson({ id: 'l1', title: '远端标题', updatedAt: 10 });
    const fetchMock = respondWith(
      jsonResponse(409, { code: 'conflict', version: 4, body: remote }),
      jsonResponse(200, { version: 5, updatedAt: 9 }),
    );

    const { enqueuePush } = await import('./queue');
    await enqueuePush('lesson', 'l1');
    await drainSyncQueue();

    expect((await getLesson('l1'))?.title).toBe('本地标题');
    expect(bodyOf(fetchMock, 1).baseVersion).toBe(4);
    expect(await getKnownVersion('lesson:l1')).toBe(5);
  });

  it('删课会发 DELETE，并把本地记的版本号一起忘掉', async () => {
    await putLesson(lesson({ id: 'l1' }));
    const fetchMock = respondWith(
      jsonResponse(200, { version: 1, updatedAt: 1 }),
      jsonResponse(200, { deleted: true }),
    );

    const { enqueuePush } = await import('./queue');
    await enqueuePush('lesson', 'l1');
    await drainSyncQueue();
    expect(await getKnownVersion('lesson:l1')).toBe(1);

    await syncLessonDeletion('l1');
    const [, init] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(init.method).toBe('DELETE');
    expect(await getKnownVersion('lesson:l1')).toBeNull();
  });
});

describe('失败与重试（FR-11.10）', () => {
  it('网络断了 → 进队列；恢复后 drain 一次就推出去并出队', async () => {
    await putVocabEntry(vocab({ id: 'v1' }));

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    await syncVocabNow();
    expect(await getQueue()).toHaveLength(1);

    respondWith(jsonResponse(200, { version: 1, updatedAt: 1 }));
    await drainSyncQueue();
    expect(await getQueue()).toHaveLength(0);
  });

  it('401 → 排队 + 通知 UI 会话失效（不能默默重试，重试一万次也是 401）', async () => {
    await putVocabEntry(vocab({ id: 'v1' }));
    respondWith(jsonResponse(401, { error: '会话已过期，请重新登录' }));

    const onSessionExpired = vi.fn();
    setSyncHooks({ onSessionExpired });

    await syncVocabNow();

    expect(onSessionExpired).toHaveBeenCalled();
    expect(await getQueue()).toHaveLength(1);
  });
});

describe('设置推送（§0 变更 28）', () => {
  it('成功后记下远端版本号', async () => {
    await putSettings({ ...DEFAULT_SETTINGS, newPerDay: 25, updatedAt: 100 });
    const fetchMock = respondWith(jsonResponse(200, { version: 1, updatedAt: 9 }));

    const { enqueuePush } = await import('./queue');
    await enqueuePush('settings');
    await drainSyncQueue();

    expect(bodyOf(fetchMock, 0).body).toMatchObject({ newPerDay: 25, updatedAt: 100 });
    expect(await getKnownVersion('settings')).toBe(1);
  });

  it('409 且远端更新 → 写回本地，并用远端版本号重推', async () => {
    await putSettings({ ...DEFAULT_SETTINGS, newPerDay: 10, updatedAt: 10 });
    const remote = { ...DEFAULT_SETTINGS, newPerDay: 42, updatedAt: 999 };
    const fetchMock = respondWith(
      jsonResponse(409, { code: 'conflict', version: 4, body: remote }),
      jsonResponse(200, { version: 5, updatedAt: 9 }),
    );

    const { enqueuePush } = await import('./queue');
    await enqueuePush('settings');
    await drainSyncQueue();

    expect((await getSettings()).newPerDay).toBe(42);
    expect(bodyOf(fetchMock, 1)).toMatchObject({ baseVersion: 4 });
    expect(await getKnownVersion('settings')).toBe(5);
  });

  it('409 但本地更新 → 本地那份原样推上去，不被远端旧值盖掉', async () => {
    await putSettings({ ...DEFAULT_SETTINGS, newPerDay: 10, updatedAt: 999 });
    const remote = { ...DEFAULT_SETTINGS, newPerDay: 42, updatedAt: 10 };
    const fetchMock = respondWith(
      jsonResponse(409, { code: 'conflict', version: 4, body: remote }),
      jsonResponse(200, { version: 5, updatedAt: 9 }),
    );

    const { enqueuePush } = await import('./queue');
    await enqueuePush('settings');
    await drainSyncQueue();

    expect((await getSettings()).newPerDay).toBe(10);
    expect(bodyOf(fetchMock, 1).body).toMatchObject({ newPerDay: 10 });
  });
});

describe('标脏（§0 变更 43：去抖窗口里的改动不该跟着页面一起消失）', () => {
  it('scheduleLessonSync 立刻把这一课标脏落库，不等那 30 秒', async () => {
    await putLesson(lesson({ id: 'l1' }));
    respondWith();

    scheduleLessonSync('l1');
    await vi.waitFor(async () => expect(await getQueue()).toHaveLength(1));
    cancelScheduledSyncs(); // 别把那个 30 秒的定时器留给下一个用例

    expect((await getQueue())[0]).toMatchObject({ kind: 'lesson', lessonId: 'l1', deferred: true });
  });

  it('没登录不标脏 —— 与「不排队」同一条理由', async () => {
    getSessionToken.mockResolvedValue(undefined);
    await putLesson(lesson({ id: 'l1' }));

    scheduleLessonSync('l1');
    await new Promise((resolve) => setTimeout(resolve, 0));
    cancelScheduledSyncs();

    expect(await getQueue()).toHaveLength(0);
  });

  it('推成功之后标脏项消失，待推送数不会一直挂着', async () => {
    await putVocabEntry(vocab({ id: 'v1' }));
    const { markPending } = await import('./queue');
    await markPending('vocab');
    respondWith(jsonResponse(200, { version: 1, updatedAt: 1 }));

    await syncVocabNow();

    expect(await getQueue()).toHaveLength(0);
  });
});

describe('一次性修复（§0 变更 43：把变更之前丢掉的那些补推一遍）', () => {
  it('第一次同步把本地每一课都推一遍，之后不再重复', async () => {
    await putLesson(lesson({ id: 'l1', updatedAt: 10 }));
    await putLesson(lesson({ id: 'l2', updatedAt: 20 }));
    // 两次 PUT + 一次拉取（拉取没有预备响应，会失败 —— pullSyncNow 自己吞掉）
    const fetchMock = respondWith(
      jsonResponse(200, { version: 1, updatedAt: 1 }),
      jsonResponse(200, { version: 1, updatedAt: 1 }),
    );

    await syncNow();

    // respondWith 的 mock 声明成无参，这里要的是真实调用里的 URL。
    const urls = (fetchMock.mock.calls as unknown as [string, RequestInit][]).map(([url]) => url);
    expect(urls.filter((u) => u.includes('lesson%3A'))).toHaveLength(2);
    expect(await getQueue()).toHaveLength(0);

    // 第二次：没有任何课要推（拉取那一次照旧失败，被吞掉）
    const again = respondWith();
    await syncNow({ force: true });
    const urlsAgain = (again.mock.calls as unknown as [string, RequestInit][]).map(([url]) => url);
    expect(urlsAgain.filter((u) => u.includes('lesson%3A'))).toHaveLength(0);
  });
});

// §0 变更 97：「网页上有 Auf dem Bock，手机上怎么都同步不到」—— 会话过期那段时间加的课，
// 重新登录之后没有任何一条路会再想起它。
describe('从没推上去过的课，登录之后自己补推（§0 变更 97）', () => {
  const lessonPuts = (fetchMock: ReturnType<typeof vi.fn>) =>
    (fetchMock.mock.calls as unknown as [string, RequestInit | undefined][])
      .filter(([url, init]) => init?.method === 'PUT' && url.includes('lesson%3A'))
      .map(([url]) => decodeURIComponent(url));

  function okFetch() {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'PUT' ? jsonResponse(200, { version: 1, updatedAt: 1 }) : jsonResponse(200, { docs: [] }),
    );
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  beforeEach(async () => {
    const { putMeta } = await import('@/db/meta');
    const { META_KEYS } = await import('@/db/schema');
    await putMeta(META_KEYS.syncRepairedAt, 1); // 9 月那次一次性修复早就跑过了
  });

  it('会话过期时加的课：当时不排队，重新登录后的第一次同步把它推上去 —— 这一条在变更之前会红', async () => {
    getSessionToken.mockResolvedValue(undefined);
    await putLesson(lesson({ id: 'bock', updatedAt: 5 }));
    scheduleLessonSync('bock');
    await new Promise((resolve) => setTimeout(resolve, 0));
    cancelScheduledSyncs(); // 页面在 30 秒内被关掉
    expect(await getQueue()).toHaveLength(0);

    getSessionToken.mockResolvedValue('tok'); // 下午重新登录
    const fetchMock = okFetch();
    await syncNow({ force: true });

    expect(lessonPuts(fetchMock)).toEqual([expect.stringContaining('lesson:bock')]);
    expect(await getKnownVersion('lesson:bock')).toBe(1);
    expect(await getQueue()).toHaveLength(0);
  });

  it('跟服务器对上过版本号的课不碰 —— 包括别的设备删掉、本机还留着旧版本号的那种（不能复活）', async () => {
    const { rememberVersion } = await import('./docs');
    await putLesson(lesson({ id: 'synced' }));
    await rememberVersion('lesson:synced', 3);
    const fetchMock = okFetch();

    await syncNow({ force: true });

    expect(lessonPuts(fetchMock)).toEqual([]);
  });

  it('没登录时什么都不标 —— 待推送数不会无意义地涨', async () => {
    getSessionToken.mockResolvedValue(undefined);
    await putLesson(lesson({ id: 'bock' }));
    await syncNow({ force: true });
    expect(await getQueue()).toHaveLength(0);
  });
});

describe('syncNow 与音频上传（变更 69）', () => {
  it('推完拉完顺带扫一遍待传音频，而且不等它 —— 一本书上百 MB，不能拖住启动', async () => {
    uploadPendingAudio.mockReturnValueOnce(new Promise(() => {})); // 永远传不完
    respondWith();
    await syncNow({ force: true });
    expect(uploadPendingAudio).toHaveBeenCalledTimes(1);
  });

  it('扫描出错不冒到 syncNow 外面', async () => {
    uploadPendingAudio.mockRejectedValueOnce(new Error('坏了'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    respondWith();
    await expect(syncNow({ force: true })).resolves.toBeUndefined();
    await Promise.resolve();
    await Promise.resolve();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

// §0 变更 95：「电脑上加的课，手机上一直不来」。成因的第二半：拉取的单飞锁原来不会过期 ——
// 一趟拉取卡住（iOS 挂起 WebView 时正在飞的请求可能永远不回来），之后每次回前台拿到的
// 都是那个死掉的 Promise，直到把 App 从后台划掉。
describe('拉取单飞锁会过期（§0 变更 95）', () => {
  /** 列表请求挂住，直到测试自己放行；放行时给一个空列表。 */
  function hangingList() {
    const releases: Array<() => void> = [];
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          releases.push(() => resolve(jsonResponse(200, { docs: [] })));
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    return { fetchMock, releaseAll: () => releases.splice(0).forEach((release) => release()) };
  }

  it('卡住的那趟没过期之前，后来的调用跟着它等，不另起一趟', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { fetchMock, releaseAll } = hangingList();
    const first = pullSyncNow({ force: true });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    vi.setSystemTime(Date.now() + 179_000);
    void pullSyncNow({ force: true });
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    releaseAll();
    await first;
  });

  it('卡过三分钟：下一次调用不再等它，自己去拉 —— 这一条在变更之前会红', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { fetchMock, releaseAll } = hangingList();
    void pullSyncNow({ force: true });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    vi.setSystemTime(Date.now() + 181_000);
    void pullSyncNow({ force: true });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    releaseAll();
  });

  it('被顶替的旧那趟后来回来了，也不会把新那趟的锁拆掉', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const releases: Array<() => void> = [];
    const fetchMock = vi.fn(
      () => new Promise<Response>((resolve) => releases.push(() => resolve(jsonResponse(200, { docs: [] })))),
    );
    vi.stubGlobal('fetch', fetchMock);

    const old = pullSyncNow({ force: true });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    vi.setSystemTime(Date.now() + 181_000);
    const fresh = pullSyncNow({ force: true });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    releases[0]!(); // 旧的回来了
    await old;
    // 新那趟还在飞：再调一次应当跟着它等，而不是第三次去拉
    void pullSyncNow({ force: true });
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(getPullActivity().runningSince).not.toBeNull();

    releases[1]!();
    await fresh;
    expect(getPullActivity().runningSince).toBeNull();
  });
});

describe('拉取状态给芯片看（§0 变更 95）', () => {
  it('正在拉 → runningSince；离线失败 → 记下人话；下一次成功 → 清掉', async () => {
    const onChange = vi.fn();
    setSyncHooks({ onChange });
    let rejectNow!: (err: Error) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((_resolve, reject) => (rejectNow = reject))),
    );
    const pending = pullSyncNow({ force: true });
    await vi.waitFor(() => expect(getPullActivity().runningSince).not.toBeNull());
    // 开始那一刻就通知了 UI —— 否则芯片要等这趟跑完才知道它在跑
    expect(onChange).toHaveBeenCalled();

    rejectNow(new TypeError('Load failed')); // Safari 离线时的原话
    expect(await pending).toBeNull();
    expect(getPullActivity()).toMatchObject({ runningSince: null, lastError: '连不上服务器（离线？）' });
    expect(getPullActivity().lastErrorAt).not.toBeNull();

    respondWith(jsonResponse(200, { docs: [] }));
    await pullSyncNow({ force: true });
    expect(getPullActivity()).toEqual({ runningSince: null, lastError: null, lastErrorAt: null });
  });

  it('服务器报错：原因照服务器的原话记', async () => {
    respondWith(jsonResponse(502, { error: '网关坏了' }));
    await pullSyncNow({ force: true });
    expect(getPullActivity().lastError).toContain('网关坏了');
  });
});

describe('syncNow：推卡住了，拉照样走（§0 变更 95）', () => {
  it('推送阶段 45 秒还没完：不再等它，先去拉', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    await putLesson(lesson({ id: 'l1' })); // 一次性修复会推它一遍 —— 这个 PUT 永远不回来
    const fetchMock = vi.fn((_url: string, init?: RequestInit) =>
      init?.method === 'PUT'
        ? new Promise<Response>(() => {})
        : Promise.resolve(jsonResponse(200, { docs: [] })),
    );
    vi.stubGlobal('fetch', fetchMock);
    const lists = () => fetchMock.mock.calls.filter(([, init]) => (init?.method ?? 'GET') === 'GET').length;

    const done = syncNow({ force: true });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1)); // 只有那个 PUT
    await vi.advanceTimersByTimeAsync(44_000);
    expect(lists()).toBe(0);
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.waitFor(() => expect(lists()).toBe(1));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // 让那个 PUT 自己的死线也走完，别把挂着的推送留给下一个用例
    await vi.advanceTimersByTimeAsync(60_000);
    await done;
    warn.mockRestore();
  });

  it('推得快就不等满上限 —— 正常时先推后拉的顺序不变', async () => {
    const order: string[] = [];
    await putLesson(lesson({ id: 'l1' }));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        order.push(init?.method ?? 'GET');
        return init?.method === 'PUT'
          ? jsonResponse(200, { version: 1, updatedAt: 1 })
          : jsonResponse(200, { docs: [] });
      }),
    );
    await syncNow({ force: true });
    expect(order).toEqual(['PUT', 'GET']);
  });
});

describe('回到前台就同步（§0 变更 95：不只靠原生 resume）', () => {
  function setVisibility(state: DocumentVisibilityState) {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    document.dispatchEvent(new Event('visibilitychange'));
  }

  afterEach(() => {
    Reflect.deleteProperty(document, 'visibilityState');
  });

  it('页面变回可见 → 推 + 拉一次；变成隐藏不动；取消订阅之后都不动', async () => {
    const fetchMock = vi.fn(async (_url: string) => jsonResponse(200, { docs: [] }));
    vi.stubGlobal('fetch', fetchMock);
    // 只数拉取（列文档）那一下：syncNow 顺带问的速背词库不归这里管
    const pulls = () => fetchMock.mock.calls.filter(([url]) => url.endsWith('/v1/docs')).length;
    // 一次性修复先跑掉，免得它在这里混进一个 PUT
    await syncNow({ force: true });
    resetPullForTests();
    fetchMock.mockClear();

    const stop = startSyncAutoRetry();
    setVisibility('hidden');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(pulls()).toBe(0);

    setVisibility('visible');
    await vi.waitFor(() => expect(pulls()).toBe(1));

    stop();
    resetPullForTests();
    setVisibility('visible');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(pulls()).toBe(1);
  });

  it('和原生 resume 同时触发：只拉一趟（节流 + 单飞兜着）', async () => {
    const fetchMock = vi.fn(async (_url: string) => jsonResponse(200, { docs: [] }));
    vi.stubGlobal('fetch', fetchMock);
    // 只数拉取（列文档）那一下：syncNow 顺带问的速背词库不归这里管
    const pulls = () => fetchMock.mock.calls.filter(([url]) => url.endsWith('/v1/docs')).length;
    await syncNow({ force: true });
    resetPullForTests();
    fetchMock.mockClear();

    const stop = startSyncAutoRetry();
    setVisibility('visible');
    void syncNow(); // main.tsx 的 onResume
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(pulls()).toBe(1);
    stop();
  });
});
