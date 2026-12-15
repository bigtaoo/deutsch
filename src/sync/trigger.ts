// FR-11.6 / FR-11.7 / FR-11.10：把「数据变了」接到「推同步服务器」上。
//
// 四条路径：
//   syncNow()               —— 启动、回前台、网络恢复时调用：先推排队的，再拉一次（FR-11.19）
//   scheduleLessonSync(id)  —— 标注/挖空变更后调用，30s 去抖（FR-11.7）
//   syncVocabNow()          —— 每次复习会话结束调用，不去抖（FR-11.6，不可重建的数据不过夜）
//   scheduleSettingsSync()  —— 改过设置后调用，5s 去抖（§0 变更 28）
//   scheduleStudySync()     —— 学习记录落库后调用，60s 去抖（FR-18.3）
//   scheduleDrillSync()     —— 速背每答一题 / 改一次标记后调用，10s 去抖（FR-22.11）
//   syncLessonDeletion(id)  —— 本地删掉一课，远端也删掉
//   drainSyncQueue()        —— 网络恢复、回前台或启动时调用，把排队的补推出去（FR-11.10）
//
// 任何一次推送失败都不会抛到调用方：数据已经在 IndexedDB 里，推送只是备份。
// 失败的后果是「进队列 + pendingCount 涨」，由 FR-11.9 的常驻状态条暴露出来。
//
// ── 409 怎么处理 ──
// 「绝不静默覆盖」（FR-11.8）在这里的落地：撞版本冲突时后端把远端现值一起带回来，
// 于是就地按 §2.4 的合并规则算出胜者，**写回本地**，再用远端版本号重推一次。
// vocab 是逐条 last-write-wins（比 fsrs.last_review），课程与设置是整体比 updatedAt。

import { uploadPendingAudio } from './audio';
import { getMeta, getSettings, putMeta, putSettings } from '@/db/meta';
import { getAllLessonIds, getAllLessons, getLesson, putLesson } from '@/db/lessons';
import { getAllVocabEntries, putVocabEntry } from '@/db/vocab';
import { META_KEYS } from '@/db/schema';
import { debounceByKey } from '@/lib/debounce';
import { mergeSettings, mergeVocabEntries } from '@/backup/merge';
import { getStudyLog, mergeStudyLogs, putStudyLog, type StudyLog } from '@/study/log';
import { getAiCache, mergeAiCaches, putAiCache, type AiCache } from '@/ai/cache';
import { getDrillState, mergeDrillStates, normalizeDrillState, putDrillState } from '@/drill/state';
import { refreshWordbank } from '@/drill/wordbank';
import type { Lesson, Settings, VocabEntry } from '@/types/models';
import { SyncAuthError, SyncConflictError } from './client';
import { markPullFailed, markPullStarted, markPullSucceeded } from './pullActivity';
import { getSessionToken } from './session';
import {
  AI_CACHE_DOC_ID,
  DRILL_DOC_ID,
  SETTINGS_DOC_ID,
  STUDY_DOC_ID,
  VOCAB_DOC_ID,
  deleteRemoteDoc,
  forgetVersion,
  getKnownVersion,
  lessonDocId,
  putRemoteDoc,
  rememberVersion,
} from './docs';
import {
  clearPending,
  drainQueue,
  enqueuePush,
  markPending,
  onNetworkRestored,
  type QueuedPush,
} from './queue';
import { pullFromServer, pullWroteData, type PullResult } from './pull';

const LESSON_DEBOUNCE_MS = 30_000;
/**
 * 设置的去抖比课程短得多：改设置是「拖一下滑块、点一下开关」的连续操作，
 * 几秒就停手，而且改完之后人很可能立刻换设备（这正是要同步它的场景）。
 * 30 秒在这里只会让「在桌面上改完、马上拿起手机」拿不到新值。
 */
const SETTINGS_DEBOUNCE_MS = 5_000;
/**
 * 学习记录的去抖最长：这份数据每 30 秒就落一次库（study/tracker.ts 的 FLUSH_SECONDS），
 * 而它跨设备的用途只有「合起来算连续天数」—— 差几分钟没有任何影响。
 * 真正要紧的那两个时刻（离开练习界面、切后台）本来就各会落一次库、各带一次去抖。
 */
const STUDY_DEBOUNCE_MS = 60_000;
/**
 * AI 缓存的去抖跟设置同一档：一次「问 AI」是一次性动作，不像课程标注那样连续改好几下，
 * 而用户问完一个词之后确实可能立刻想在另一台设备上看到答案（比如手机上问完想在电脑上接着抄）。
 */
const AI_CACHE_DEBOUNCE_MS = 5_000;
/**
 * 速背一题几秒，一轮二十题。每答一题推一次是二十次往返；攒 10 秒，
 * 一轮做完、放下手机之前那一趟也就推上去了（离开页面时还会再推一次）。
 */
const DRILL_DEBOUNCE_MS = 10_000;

export interface SyncHooks {
  /** UI 用来刷新 pendingCount / lastSuccessAt / 错误横幅。 */
  onChange?: () => void;
  /** 合并把远端数据写进了本地库 —— 内存里的 store 得重新读一遍，否则界面还是旧的。 */
  onRemoteDataWritten?: () => void;
  /** 会话失效（令牌过期或账号被移出白名单）：要把 UI 切回「未登录」并提示。 */
  onSessionExpired?: () => void;
}

let hooks: SyncHooks = {};

export function setSyncHooks(next: SyncHooks): void {
  hooks = next;
}

async function recordSuccess(): Promise<void> {
  const existing = (await getMeta<{ lastSuccessAt?: number }>(META_KEYS.syncStatus)) ?? {};
  await putMeta(META_KEYS.syncStatus, { ...existing, lastSuccessAt: Date.now() });
}

// ── vocab ────────────────────────────────────────────────────────────────

async function pushVocab(token: string): Promise<void> {
  const local = await getAllVocabEntries();
  const docId = VOCAB_DOC_ID;

  try {
    const { version } = await putRemoteDoc(token, docId, await getKnownVersion(docId), local);
    await rememberVersion(docId, version);
  } catch (err) {
    if (!(err instanceof SyncConflictError)) throw err;

    const remote = Array.isArray(err.body) ? (err.body as VocabEntry[]) : [];
    const { merged, summary } = mergeVocabEntries(local, remote);
    // 只写远端赢了的那几条，不是整库回写 —— 生词上千条时那是一次没必要的全表写入。
    const changed = new Set([...summary.addedVocab, ...summary.updatedVocab]);
    await Promise.all(merged.filter((e) => changed.has(e.id)).map((e) => putVocabEntry(e)));
    if (changed.size > 0) hooks.onRemoteDataWritten?.();

    const { version } = await putRemoteDoc(token, docId, err.version, merged);
    await rememberVersion(docId, version);
  }

  await recordSuccess();
}

// ── 单课 ─────────────────────────────────────────────────────────────────

async function pushLesson(token: string, lessonId: string): Promise<void> {
  const lesson = await getLesson(lessonId);
  if (!lesson) return; // 已经被删了：删除走 syncLessonDeletion，这里什么都不做
  const docId = lessonDocId(lessonId);

  try {
    const { version } = await putRemoteDoc(token, docId, await getKnownVersion(docId), lesson);
    await rememberVersion(docId, version);
  } catch (err) {
    if (!(err instanceof SyncConflictError)) throw err;

    const remote = (err.body ?? null) as Lesson | null;
    if (remote && remote.updatedAt > lesson.updatedAt) {
      // 远端更新（另一台设备刚改过这一课）：接受远端，本地这份让位。
      // 不再回推 —— 远端已经是胜者，重推只会白涨一个版本号。
      await putLesson(remote);
      await rememberVersion(docId, err.version);
      hooks.onRemoteDataWritten?.();
    } else {
      const { version } = await putRemoteDoc(token, docId, err.version, lesson);
      await rememberVersion(docId, version);
    }
  }

  await recordSuccess();
}

async function pushLessonDeletion(token: string, lessonId: string): Promise<void> {
  const docId = lessonDocId(lessonId);
  await deleteRemoteDoc(token, docId);
  await forgetVersion(docId);
  await recordSuccess();
}

// ── settings ─────────────────────────────────────────────────────────────

async function pushSettings(token: string): Promise<void> {
  const local = await getSettings();
  const docId = SETTINGS_DOC_ID;

  try {
    const { version } = await putRemoteDoc(token, docId, await getKnownVersion(docId), local);
    await rememberVersion(docId, version);
  } catch (err) {
    if (!(err instanceof SyncConflictError)) throw err;

    // 409：另一台设备也改过设置。整体比 updatedAt，远端赢就写回本地（§2.4）。
    const remote = (err.body ?? null) as Settings | null;
    const { merged, changed } = remote ? mergeSettings(local, remote) : { merged: local, changed: false };
    if (changed) {
      await putSettings(merged);
      hooks.onRemoteDataWritten?.();
    }
    const { version } = await putRemoteDoc(token, docId, err.version, merged);
    await rememberVersion(docId, version);
  }

  await recordSuccess();
}

// ── 学习记录（FR-18）─────────────────────────────────────────────────────

async function pushStudyLog(token: string): Promise<void> {
  const local = await getStudyLog();
  const docId = STUDY_DOC_ID;

  try {
    const { version } = await putRemoteDoc(token, docId, await getKnownVersion(docId), local);
    await rememberVersion(docId, version);
  } catch (err) {
    if (!(err instanceof SyncConflictError)) throw err;

    // 409：另一台设备也在学。这份数据的合并是**逐格取 max**，没有「谁赢」这回事 ——
    // 两台设备各占各的格子，合并之后两边的时长都还在（study/log.ts 文件头）。
    const remote = (err.body ?? null) as StudyLog | null;
    const { merged, changed } = remote
      ? mergeStudyLogs(local, remote)
      : { merged: local, changed: false };
    if (changed) {
      await putStudyLog(merged);
      hooks.onRemoteDataWritten?.();
    }
    const { version } = await putRemoteDoc(token, docId, err.version, merged);
    await rememberVersion(docId, version);
  }

  await recordSuccess();
}

// ── AI 补充解释缓存（变更 49）────────────────────────────────────────────

async function pushAiCache(token: string): Promise<void> {
  const local = await getAiCache();
  const docId = AI_CACHE_DOC_ID;

  try {
    const { version } = await putRemoteDoc(token, docId, await getKnownVersion(docId), local);
    await rememberVersion(docId, version);
  } catch (err) {
    if (!(err instanceof SyncConflictError)) throw err;

    // 409：另一台设备也问过 AI。逐词比 ts，见 ai/cache.ts。
    const remote = (err.body ?? null) as AiCache | null;
    const { merged, changed } = remote ? mergeAiCaches(local, remote) : { merged: local, changed: false };
    if (changed) {
      await putAiCache(merged);
      hooks.onRemoteDataWritten?.();
    }
    const { version } = await putRemoteDoc(token, docId, err.version, merged);
    await rememberVersion(docId, version);
  }

  await recordSuccess();
}

// ── 速背（FR-22.11）──────────────────────────────────────────────────────

async function pushDrill(token: string): Promise<void> {
  const local = await getDrillState();
  const docId = DRILL_DOC_ID;

  try {
    const { version } = await putRemoteDoc(token, docId, await getKnownVersion(docId), local);
    await rememberVersion(docId, version);
  } catch (err) {
    if (!(err instanceof SyncConflictError)) throw err;

    // 409：另一台设备也在背。逐键比 ts，见 drill/state.ts。
    const { merged, changed } = mergeDrillStates(local, normalizeDrillState(err.body));
    if (changed) {
      await putDrillState(merged);
      hooks.onRemoteDataWritten?.();
    }
    const { version } = await putRemoteDoc(token, docId, err.version, merged);
    await rememberVersion(docId, version);
  }

  await recordSuccess();
}

// ── 统一的「试一次，失败就进队列」外壳 ───────────────────────────────────

async function runPush(item: QueuedPush): Promise<void> {
  const token = await getSessionToken();
  if (!token) throw new SyncAuthError('尚未登录');
  if (item.kind === 'vocab') return pushVocab(token);
  if (item.kind === 'settings') return pushSettings(token);
  if (item.kind === 'study') return pushStudyLog(token);
  if (item.kind === 'aiCache') return pushAiCache(token);
  if (item.kind === 'drill') return pushDrill(token);
  if (!item.lessonId) return;
  if (item.kind === 'lesson') return pushLesson(token, item.lessonId);
  return pushLessonDeletion(token, item.lessonId);
}

async function attempt(kind: QueuedPush['kind'], lessonId?: string): Promise<void> {
  // 没登录：不排队。手动导出（FR-11.11）仍然是随时可用的第二道保险，
  // 而一个永远推不出去的队列只会让 pendingCount 无意义地涨。
  const token = await getSessionToken();
  if (!token) return;

  try {
    await runPush({ id: '', kind, lessonId, enqueuedAt: Date.now() });
    // 推上去了，标脏项（markPending，§0 变更 43）就没用了。
    await clearPending(kind, lessonId);
  } catch (err) {
    if (err instanceof SyncAuthError) {
      // 会话没了：排队等重新登录之后一起补推，同时让 UI 立刻说清楚。
      await enqueuePush(kind, lessonId);
      hooks.onSessionExpired?.();
    } else {
      await enqueuePush(kind, lessonId);
    }
  } finally {
    hooks.onChange?.();
  }
}

const lessonDebouncer = debounceByKey<string, []>(
  (lessonId) => attempt('lesson', lessonId),
  LESSON_DEBOUNCE_MS,
);

// 设置只有一份，所以 key 是个常量 —— 借同一个去抖器只是为了不再写一遍计时器逻辑。
const settingsDebouncer = debounceByKey<'settings', []>(
  () => attempt('settings'),
  SETTINGS_DEBOUNCE_MS,
);

const studyDebouncer = debounceByKey<'study', []>(() => attempt('study'), STUDY_DEBOUNCE_MS);

const aiCacheDebouncer = debounceByKey<'aiCache', []>(() => attempt('aiCache'), AI_CACHE_DEBOUNCE_MS);

const drillDebouncer = debounceByKey<'drill', []>(() => attempt('drill'), DRILL_DEBOUNCE_MS);

/**
 * 去抖窗口一开始就把这一项标脏落库（§0 变更 43）。
 *
 * 去抖定时器只活在内存里，窗口没到就关页面 = 那次推送连同它要推的改动一起消失，
 * 而且再也没人想起来（理由见 queue.ts 的 markPending）。落一次库，
 * 下次启动的 drain 就会把它补推出去。
 *
 * 没登录时什么都不做 —— 与 attempt() 同一条理由：一个永远推不出去的队列
 * 只会让 pendingCount 无意义地涨，而手动导出（FR-11.11）始终是另一道保险。
 */
function markDirty(kind: QueuedPush['kind'], lessonId?: string): void {
  void (async () => {
    if (!(await getSessionToken())) return;
    await markPending(kind, lessonId);
  })();
}

/** FR-11.7：该课导入完成、或标注/挖空变更后触发，去抖 30s。 */
export function scheduleLessonSync(lessonId: string): void {
  markDirty('lesson', lessonId);
  lessonDebouncer.schedule(lessonId);
}

/** §0 变更 28：改过设置后触发，去抖 5s。 */
export function scheduleSettingsSync(): void {
  markDirty('settings');
  settingsDebouncer.schedule('settings');
}

/** FR-18.3：学习记录落库后触发，去抖 60s。 */
export function scheduleStudySync(): void {
  markDirty('study');
  studyDebouncer.schedule('study');
}

/** 变更 49：`explainWithAi` 每次问到新答案后触发，去抖 5s。 */
export function scheduleAiCacheSync(): void {
  markDirty('aiCache');
  aiCacheDebouncer.schedule('aiCache');
}

/** FR-22.11：速背答完一题、改了标记 / 中文 / 偏好、加了手动词之后触发，去抖 10s。 */
export function scheduleDrillSync(): void {
  markDirty('drill');
  drillDebouncer.schedule('drill');
}

/** 离开速背页时调用：不等去抖，这一轮的进度不过夜（与 FR-11.6 同一个理由）。 */
export async function syncDrillNow(): Promise<void> {
  drillDebouncer.cancelAll();
  await attempt('drill');
}

/** 测试与卸载用；正常流程让去抖自然到期。 */
export function cancelScheduledSyncs(): void {
  lessonDebouncer.cancelAll();
  settingsDebouncer.cancelAll();
  studyDebouncer.cancelAll();
  aiCacheDebouncer.cancelAll();
  drillDebouncer.cancelAll();
}

/** FR-11.6：每次复习会话结束触发。 */
export async function syncVocabNow(): Promise<void> {
  await attempt('vocab');
}

/** 本地删课之后调用，让远端也别留着。 */
export async function syncLessonDeletion(lessonId: string): Promise<void> {
  lessonDebouncer.cancelAll();
  await attempt('lesson-delete', lessonId);
}

/** FR-11.10：把排队的推送重新试一遍。成功的出队，失败的留着。 */
export async function drainSyncQueue(): Promise<void> {
  const token = await getSessionToken();
  if (!token) return;
  await drainQueue(runPush);
  hooks.onChange?.();
}

// ── 拉（FR-11.19 / §0 变更 34）────────────────────────────────────────────

/**
 * 两次自动拉取之间的最小间隔。
 *
 * 有这个节流是因为触发点里有一个 **onResume**：iOS 上「切出去看一眼通知再切回来」
 * 会连着发好几次，而每一次都要一趟 `GET /v1/docs`。60 秒足够让「在桌面上改完、
 * 马上拿起手机」这条路径感觉是即时的（拿起手机就是一次 resume），
 * 又不会把弱网下的往返次数变成噪声。
 */
const PULL_THROTTLE_MS = 60_000;

/**
 * 一趟拉取超过这么久还没回来，就不再让后来的调用等它（§0 变更 95）。
 *
 * 每个请求本身都有死线（client.ts 的 `SYNC_TIMEOUT_MS`），一趟正常跑完远用不了这么久；
 * 这一层只防一件事：**万一哪一步又漏了死线**，单飞锁不能变成「这个会话里再也拉不了」。
 * 原来的锁没有过期 —— iOS 把 WebView 挂起时正在飞的请求可能永远不回来，
 * 之后每一次回前台拿到的都是那个死掉的 Promise，直到把 App 从后台划掉。
 * 形状照热更的 `IN_FLIGHT_STALE_MS`（变更 61），同一种坏法。
 */
const PULL_STALE_MS = 180_000;

/**
 * `syncNow()` 里「先推后拉」的那个「先」最多等多久。
 * 推送队列里每一项都有死线，但项数不定；推不动的时候不能让拉也跟着停 ——
 * 「电脑上加的课手机上不来」比「这台设备的改动晚一点上去」更难被察觉。
 */
const PUSH_BEFORE_PULL_MAX_MS = 45_000;

let lastPullStartedAt = 0;
let pullInFlight: { promise: Promise<PullResult | null>; startedAt: number } | null = null;

/**
 * 拉一次，失败不抛。返回 null = 没跑（未登录 / 被节流 / 出错）。
 *
 * **单飞**：启动那一刻 App.tsx 和 onResume 可能几乎同时调进来，
 * 两个并发的拉取会各自 rememberVersion，互相把对方的合并结果当成「远端新值」。
 * 单飞的锁会过期，见 `PULL_STALE_MS`。
 */
export async function pullSyncNow(options: { force?: boolean } = {}): Promise<PullResult | null> {
  const token = await getSessionToken();
  if (!token) return null;
  const now = Date.now();
  if (pullInFlight && now - pullInFlight.startedAt < PULL_STALE_MS) return pullInFlight.promise;
  if (!options.force && now - lastPullStartedAt < PULL_THROTTLE_MS) return null;

  lastPullStartedAt = now;
  const entry = { promise: Promise.resolve<PullResult | null>(null), startedAt: now };
  pullInFlight = entry;
  markPullStarted(now);
  hooks.onChange?.();
  entry.promise = (async () => {
    // 被一趟更新的拉取顶替之后（锁过期），这一趟的结局就不该再改状态了。
    const current = () => pullInFlight === entry;
    try {
      const result = await pullFromServer({ force: options.force });
      // 合并把别的设备的数据写进了本地库 —— 内存里的 store 得重读，否则界面还是旧的。
      if (pullWroteData(result)) hooks.onRemoteDataWritten?.();

      // 本地赢了的那部分要回推，否则它一直停在这台设备上（拉不等于远端赢，§2.4）。
      if (result.vocabNeedsPush) await attempt('vocab');
      if (result.settingsNeedsPush) await attempt('settings');
      if (result.studyNeedsPush) await attempt('study');
      if (result.aiCacheNeedsPush) await attempt('aiCache');
      if (result.drillNeedsPush) await attempt('drill');
      for (const lessonId of result.lessonsNeedPush) await attempt('lesson', lessonId);

      // 单个文档坏掉不让整次拉取失败（pull.ts），但也不能一声不响。
      if (result.failures.length > 0) console.warn('[sync] 拉取时有文档失败：', result.failures);
      if (current()) markPullSucceeded();
      return result;
    } catch (err) {
      if (err instanceof SyncAuthError) hooks.onSessionExpired?.();
      // 别的错误（离线、超时、服务器 5xx）不弹红字：芯片里「上次拉取」那一行自己会变旧，
      // 点开能看到这次为什么没拉成（§12.3.1）——那是比一条时隐时现的横幅更诚实的信号。
      if (current()) markPullFailed(describeError(err), Date.now());
      return null;
    } finally {
      if (current()) pullInFlight = null;
      hooks.onChange?.();
    }
  })();
  return entry.promise;
}

/** 失败原因写给人看：离线、超时、服务器报错各说各的。 */
function describeError(err: unknown): string {
  if (err instanceof Error && err.message) {
    // Safari 的离线报错是一句「Load failed」，Chrome 是「Failed to fetch」—— 都翻成人话。
    if (err.name === 'TypeError') return '连不上服务器（离线？）';
    return err.message;
  }
  return String(err);
}

/**
 * FR-11.19：一次完整的同步 —— 先把排队的推出去，再拉一次。
 * 启动（App.tsx）、回前台（main.tsx 的 onResume + 本文件的 visibilitychange）、网络恢复都走这条；
 * 状态芯片上的「现在拉一次」也是它（带 force）。
 *
 * 先推后拉：推完再拉，远端拿到的就是这台设备的最新状态，
 * 于是拉回来的合并结果不会把刚要推的东西判成「本地更旧」。
 * 但「先」有上限（`PUSH_BEFORE_PULL_MAX_MS`）：推卡住了，拉照样走 —— 合并按 updatedAt，
 * 先拉后推只是多一次 409 往返，不会丢东西。
 */
export async function syncNow(options: { force?: boolean } = {}): Promise<void> {
  const pushPhase = (async () => {
    await repairUnpushed();
    await markNeverPushedLessons();
    await drainSyncQueue();
  })();
  // 超过上限之后它才失败的话，没人在等它了 —— 记一笔，别变成未处理的拒绝。
  pushPhase.catch((err: unknown) => console.warn('[sync] 推送阶段失败', err));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      pushPhase,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, PUSH_BEFORE_PULL_MAX_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
  await pullSyncNow(options);
  // 变更 69：还没传上服务器的手动课音频。不等它 —— 一本书上百 MB，启动不该被它拖住；
  // 它自己单飞、幂等，失败了下一次 syncNow 再扫到。
  void uploadPendingAudio().catch((err: unknown) => console.warn('[audio] 扫描上传失败', err));
  // FR-22.3：速背词库顺手问一次有没有新版 —— 手机在有网时拿到，地铁里才练得了。
  // 失败不抛（refreshWordbank 自己吞），同样不等它。
  //
  // **只在登录了的时候**：接口本身不要求登录，但这里是「启动 / 回前台」这条路，
  // 而这条路上别的东西全都先看登录 —— 没登录的设备一启动就去敲服务器，
  // e2e 当场抓到过（本机构建的 origin 不在服务器的跨域白名单里，控制台多一条红字）。
  // 没登录的设备照样能拿到词库：打开速背页那一刻 DrillPage 自己会问。
  if (await getSessionToken()) void refreshWordbank();
}

/** 测试用：丢掉上一个用例留下的拉取状态（有的用例故意让请求永远不回来）。 */
export function resetPullForTests(): void {
  pullInFlight = null;
  lastPullStartedAt = 0;
}

/**
 * 一次性修复（§0 变更 43）：把本地每一课都标一次脏，让 drain 补推一遍。
 *
 * 变更 43 之前，去抖窗口里关掉页面的那次推送会整个丢掉，**而且没有任何补救路径**
 * （queue.ts 的 markPending 说明了为什么拉取那条兜底看不见它）。已经丢掉的那些
 * 不会因为「以后不再丢」而回来 —— 最典型的受害者是「桌面上对齐完就关」：
 * 时间戳留在了桌面本地，手机拉到的还是导入时那份空的，于是在手机上又对一遍。
 *
 * 覆盖别人的风险：没有。远端更新的那几课由 pushLesson 的 409 分支照常让位。
 * 代价是升级后第一次同步会把每一课推一遍（几十课 × 几十 KB），只此一次。
 */
async function repairUnpushed(): Promise<void> {
  if (await getMeta<number>(META_KEYS.syncRepairedAt)) return;
  // 没登录就先不记「修过了」：下次启动（或登录之后）再补这一遍。
  if (!(await getSessionToken())) return;
  for (const lesson of await getAllLessons()) await markPending('lesson', lesson.id);
  await putMeta(META_KEYS.syncRepairedAt, Date.now());
}

/**
 * 每次同步都扫一遍：本地有、但从没跟服务器对上过版本号的课，标脏补推（§0 变更 97）。
 *
 * 真实症状：「网页上有 Auf dem Bock，手机上怎么都同步不到」。服务器上根本没有这一课 ——
 * 2026-12-02 上午桌面的会话正好过期（09-03 那次登录的 90 天到了），那时候加的课
 * 按设计不标脏、不排队（未登录不攒一个永远推不出去的队列）；下午重新登录之后，
 * **没有任何一条路会再想起它**：拉取只看远端有的文档，一次性修复早在 9 月就跑过了，
 * 而这一课之后再没改过，去抖那条也不会再触发。
 *
 * 判据为什么是「版本号表里没有它」：推成功、拉到过都会记版本号；被别的设备删掉的课
 * 本机仍记着旧版本号（拉取不删本地），所以不会被这里复活。代价只是一次 meta 读 +
 * 一次只取 key 的 IndexedDB 读 —— 回前台就跑，所以不读整课。
 *
 * 没登录时不做 —— 与 markDirty 同一条理由；登录之后的第一次 syncNow 会把那段时间加的课一起补上。
 */
async function markNeverPushedLessons(): Promise<void> {
  if (!(await getSessionToken())) return;
  const known = (await getMeta<Record<string, number>>(META_KEYS.syncVersions)) ?? {};
  for (const id of await getAllLessonIds()) {
    if (known[lessonDocId(id)] == null) await markPending('lesson', id);
  }
}

/**
 * 启动时调一次：网络恢复、页面回到前台时自动推 + 拉。返回取消订阅函数。
 *
 * **回到前台为什么在这里还要再接一遍**（§0 变更 95）：原生壳另有一条 Capacitor 的 `resume`
 * （main.tsx → native.ts），但那条要先取一个插件 chunk 才挂得上，而「取 chunk 永远不回来」
 * 在 iOS 壳上已经真实发生过（变更 59）—— 挂不上的症状是「手机只在冷启动时拉」，
 * 而后台音频模式（变更 84）开了之后，App 几乎不再冷启动。`visibilitychange` 是浏览器自己的事件，
 * 什么都不用取；两条都触发时由拉取的 60 秒节流与单飞兜着，只跑一趟。
 * 桌面浏览器切回这个标签页也走它 —— 那同样是「拿起另一台设备」。
 */
export function startSyncAutoRetry(): () => void {
  const stopOnline = onNetworkRestored(() => void syncNow());
  if (typeof document === 'undefined') return stopOnline;
  const onVisible = () => {
    if (document.visibilityState === 'visible') void syncNow();
  };
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    stopOnline();
    document.removeEventListener('visibilitychange', onVisible);
  };
}
