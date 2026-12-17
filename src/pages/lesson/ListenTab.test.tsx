// 通听的逐词高亮（FR-5.3）—— 这个文件只守一件事：**当前词必须看得出来**。
//
// 写它的起因是一个只在 iPhone 上出现的症状（§0 变更 58）：当前词原来用的是
// `bg-warn-soft`，而它所在的当前行底色**正是** `bg-warn-soft` —— 两者同色，
// 剩下的差别只有一档字重（font-medium）。Windows 上 400/500 一眼可辨，
// iPhone 的 SF Pro 在 19px 下几乎看不出来，于是「网页上有高亮、手机上没有」。
//
// 所以这里的断言故意写成**两个类之间的关系**，而不是「等于某个类名」：
// 当前词的底色不许是当前行的底色。换别的配色照样过，退回同色就红。

import { afterEach, describe, it, expect, beforeEach, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { ListenTab } from './ListenTab';
import { audioPlayer } from '@/audio/player';
import { useLessonStore } from '@/state/useLessonStore';
import { useSettingsStore } from '@/state/useSettingsStore';
import { DEFAULT_SETTINGS } from '@/db/meta';
import type { Lesson, Sentence } from '@/types/models';

// 订阅进来的时间回调存在这里，测试自己推播放位置 —— jsdom 里既没有音频也没有 rAF 的真时钟。
let tick: ((time: number) => void) | null = null;

vi.mock('@/audio/player', () => ({
  audioPlayer: {
    subscribe: (fn: (time: number) => void) => {
      tick = fn;
      return () => {
        tick = null;
      };
    },
    element: () => document.createElement('audio'),
    play: vi.fn(async () => {}),
    pause: vi.fn(),
    load: vi.fn(async () => {}),
    seek: vi.fn(),
    setRate: vi.fn(),
    duration: 30,
    currentTime: 0,
    paused: true,
    loadedLessonId: null,
  },
  readAudioDuration: vi.fn(async () => 30),
}));

// 音频 Blob 不在这条路径上：没有它这一页照样要把文本和高亮画对（播放条自己说「素材未下载」）。
vi.mock('@/db/cache', () => ({ getAudioBlob: vi.fn(async () => undefined) }));

function sentence(index: number, text: string, start: number, end: number, words: [string, number, number][]): Sentence {
  return {
    index,
    text,
    charStart: 0,
    charEnd: text.length,
    startTime: start,
    endTime: end,
    endTimeExplicit: true,
    timingSource: 'auto',
    blanks: [],
    markedDifficult: false,
    excluded: false,
    words: words.map(([w, s, e]) => ({
      charStart: text.indexOf(w),
      charEnd: text.indexOf(w) + w.length,
      start: s,
      end: e,
    })),
  };
}

function lessonWith(sentences: Sentence[]): Lesson {
  return {
    id: 'l1',
    title: 'Auch Polizisten brauchen mal Hilfe',
    source: { type: 'manual' },
    audioDuration: 30,
    sentences,
    createdAt: 0,
    updatedAt: 0,
  };
}

const LESSON: Lesson = {
  id: 'l1',
  title: 'Auch Polizisten brauchen mal Hilfe',
  source: { type: 'manual' },
  audioDuration: 30,
  sentences: [
    sentence(0, 'Stärke zeigen in jeder Situation', 0, 5, [
      ['Stärke', 0, 1],
      ['zeigen', 1, 2],
      ['in', 2, 3],
      ['jeder', 3, 4],
      ['Situation', 4, 5],
    ]),
    sentence(1, 'Was aber wenn die Beamten Hilfe brauchen', 5, 10, [
      ['Was', 5, 6],
      ['aber', 6, 7],
      ['wenn', 7, 8],
    ]),
  ],
  createdAt: 0,
  updatedAt: 0,
};

beforeEach(() => {
  // 只清调用记录，不动上面那些 mock 的实现（`resetAllMocks` 才会清实现，
  // 那会让 `audioPlayer.play` 变成返回 undefined 的空壳，`void play()` 当场炸）。
  vi.clearAllMocks();
  // jsdom 没有 Element.scrollTo（自动滚动那条 effect 每次高亮换行都会调它）
  Element.prototype.scrollTo = vi.fn();
  tick = null;
  useLessonStore.setState({ lessons: [LESSON], caches: {} });
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS, loaded: true });
});

async function expand(time: number) {
  render(<ListenTab lesson={LESSON} cache={undefined} />);
  await act(async () => {
    screen.getByRole('button', { name: '看文本' }).click();
  });
  await act(async () => {
    tick?.(time);
  });
}

describe('ListenTab — 逐词高亮', () => {
  it('当前词的底色不等于当前行的底色（否则手机上只剩字重可看）', async () => {
    await expand(3.2); // 第一句的 "jeder"

    const word = screen.getByText('jeder');
    const line = word.closest('li')!;

    expect(word).toHaveAttribute('data-active');
    // 行确实是「当前行」那一档
    expect(line.className).toContain('bg-warn-soft');
    // 而词的底色不许是同一个令牌 —— 这正是变更 58 修掉的那个坏法
    expect(word.className).toContain('bg-warn');
    expect(word.className).not.toContain('bg-warn-soft');
  });

  it('高亮跟着时间走，同一时刻只有一个词是当前词', async () => {
    await expand(3.2);
    expect(screen.getByText('jeder')).toHaveAttribute('data-active');
    expect(document.querySelectorAll('[data-active]')).toHaveLength(1);

    await act(async () => {
      tick?.(4.5); // 走到 "Situation"
    });
    expect(screen.getByText('Situation')).toHaveAttribute('data-active');
    expect(screen.getByText('jeder')).not.toHaveAttribute('data-active');
  });

  it('播放位置落在句间空档时不标任何词（只留「刚读完」那一行）', async () => {
    await expand(3.2);

    await act(async () => {
      tick?.(12); // 两句都结束了
    });
    expect(document.querySelectorAll('[data-active]')).toHaveLength(0);
  });
});

describe('ListenTab — 点词与行号', () => {
  it('点一个词就从那个词开始播（FR-5.3）', async () => {
    render(<ListenTab lesson={LESSON} cache={undefined} />);
    await act(async () => {
      screen.getByRole('button', { name: '看文本' }).click();
    });

    await act(async () => {
      screen.getByText('jeder').click();
    });

    expect(audioPlayer.play).toHaveBeenCalledWith(3);
  });

  it('整句没有时间戳时点它不播 —— 不知道该跳到哪儿，就别假装能跳', async () => {
    const untimed: Sentence = {
      ...sentence(0, 'Ein Satz ohne Zeitstempel', 0, 1, []),
      startTime: undefined,
      endTime: undefined,
      timingSource: undefined,
      words: undefined,
    };
    const lesson = lessonWith([untimed]);
    useLessonStore.setState({ lessons: [lesson] });

    render(<ListenTab lesson={lesson} cache={undefined} />);
    await act(async () => {
      screen.getByRole('button', { name: '看文本' }).click();
    });

    await act(async () => {
      screen.getByText('Zeitstempel').click();
    });

    expect(audioPlayer.play).not.toHaveBeenCalled();
    // 而且这一课该明说为什么展开了也不会亮
    expect(screen.getByText(/这一课还没对齐过/)).toBeTruthy();
  });

  it('低置信句的行号带 ?，点一下把这一句标成「人耳确认过」（FR-15.19）', async () => {
    const lesson = lessonWith([
      { ...sentence(0, 'Ein guter Satz', 0, 5, [['Ein', 0, 1]]), timingConfidence: -0.02 },
      { ...sentence(1, 'Ein zweifelhafter Satz', 5, 10, [['Ein', 5, 6]]), timingConfidence: -1.5 },
    ]);
    const patchLesson = vi.fn();
    useLessonStore.setState({ lessons: [lesson], patchLesson });

    render(<ListenTab lesson={lesson} cache={undefined} />);
    await act(async () => {
      screen.getByRole('button', { name: '看文本' }).click();
    });

    const gutter = screen.getByLabelText('第 2 句：确认对齐无误');
    expect(gutter.textContent).toBe('2?');

    await act(async () => {
      gutter.click();
    });

    expect(patchLesson).toHaveBeenCalledWith('l1', expect.any(Function));
    // 那个更新函数真的把 timingChecked 打上了 —— 接上线了但写错字段，界面上看不出来
    const update = patchLesson.mock.calls[0][1] as (l: Lesson) => Lesson;
    expect(update(lesson).sentences[1].timingChecked).toBe(true);
  });
});

describe('ListenTab — 三条提示的出现条件', () => {
  it('只有句级时间戳时说清楚为什么不逐词亮（老数据）', async () => {
    const lesson = lessonWith([
      { ...sentence(0, 'Nur auf Satzebene', 0, 5, []), words: undefined },
    ]);
    useLessonStore.setState({ lessons: [lesson] });

    render(<ListenTab lesson={lesson} cache={undefined} />);
    await act(async () => {
      screen.getByRole('button', { name: '看文本' }).click();
    });

    expect(screen.getByText(/只有句级时间戳/)).toBeTruthy();
  });

  it('词级时间戳齐全时这三条一条都不出现（§12.3：一切正常就静默）', async () => {
    render(<ListenTab lesson={LESSON} cache={undefined} />);
    await act(async () => {
      screen.getByRole('button', { name: '看文本' }).click();
    });

    expect(screen.queryByText(/这一课还没对齐过/)).toBeNull();
    expect(screen.queryByText(/只有句级时间戳/)).toBeNull();
    expect(screen.queryByText(/对齐置信度偏低/)).toBeNull();
  });

  it('没贴过译文的课不摆「显示中文」那个按钮（FR-19.4）', async () => {
    render(<ListenTab lesson={LESSON} cache={undefined} />);
    await act(async () => {
      screen.getByRole('button', { name: '看文本' }).click();
    });
    expect(screen.queryByText(/显示中文|不显示中文/)).toBeNull();

    const translated = lessonWith([
      { ...LESSON.sentences[0], translation: '在任何情况下都展现出强大' },
      LESSON.sentences[1],
    ]);
    // 卸掉上一份再渲染：同一个 document 里叠两份的话，「看文本」会有两个
    cleanup();
    useLessonStore.setState({ lessons: [translated] });
    render(<ListenTab lesson={translated} cache={undefined} />);
    await act(async () => {
      screen.getByRole('button', { name: '看文本' }).click();
    });

    // §12.30：开关的字不随状态变，开没开看 aria-pressed（以前是「显示中文 / 不显示中文」来回换字）
    const toggle = screen.getByRole('button', { name: '显示中文' });
    expect(toggle).toHaveAttribute('aria-pressed');
    const before = toggle.getAttribute('aria-pressed');
    await act(async () => {
      toggle.click();
    });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '显示中文' }).getAttribute('aria-pressed')).not.toBe(before),
    );
  });
});

// ── §12.26（变更 93）：练习页只留「现在这一下要用的东西」 ──

/** 一课里混进几句低置信：中位数附近若干句 + 明显掉下来的一句。 */
function lessonWithPending(): Lesson {
  const conf = [-0.02, -0.03, -0.02, -1.4];
  return lessonWith(
    conf.map((c, i) => ({
      ...sentence(i, `Satz ${i}`, i * 5, i * 5 + 5, []),
      timingConfidence: c,
    })),
  );
}

describe('ListenTab — 二级入口与一次性提示（§12.26）', () => {
  it('有低置信句时工具条上是一个小按钮，不是头部那一段黄字', async () => {
    const lesson = lessonWithPending();
    useLessonStore.setState({ lessons: [lesson] });
    render(<ListenTab lesson={lesson} cache={undefined} />);

    // 文本还折叠着，按钮就在了 —— 它本身就是「怎么办」的入口
    expect(screen.getByText('1 句待核对')).toBeTruthy();
  });

  it('点「N 句待核对」会切到「看文本」 —— 一下就到现场', async () => {
    const lesson = lessonWithPending();
    useLessonStore.setState({ lessons: [lesson] });
    render(<ListenTab lesson={lesson} cache={undefined} />);

    await act(async () => {
      screen.getByText('1 句待核对').click();
    });
    expect(screen.getByRole('button', { name: '看文本' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/行号带 \? 的 1 句对齐置信度偏低/)).toBeTruthy();
  });

  it('没有低置信句就连那个按钮都没有（一切正常就静默）', () => {
    render(<ListenTab lesson={LESSON} cache={undefined} />);
    expect(screen.queryByText(/句待核对/)).toBeNull();
  });

  it('这一课没写过笔记时，底部一个笔记框都不画', () => {
    render(<ListenTab lesson={LESSON} cache={undefined} />);
    expect(screen.queryByText(/^笔记 · /)).toBeNull();
  });

  it('写过笔记的课才在底部留一行可展开的「笔记 · N 行」', () => {
    const lesson = { ...LESSON, notes: '两个听不出来的地方\nabsehen von' };
    useLessonStore.setState({ lessons: [lesson] });
    render(<ListenTab lesson={lesson} cache={undefined} />);
    expect(screen.getByText('笔记 · 2 行')).toBeTruthy();
  });
});

describe('ListenTab — 「先不看文本听一遍」只说一次', () => {
  let store: Record<string, string>;

  beforeEach(() => {
    store = {};
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => {
        store[k] = v;
      },
      removeItem: (k: string) => delete store[k],
    });
  });

  // 别把这个 stub 漏给后面的用例 —— 测试间的全局泄漏在这个仓库咬过两次。
  afterEach(() => vi.unstubAllGlobals());

  it('第一次打开说一次，换一课再打开就不说了', () => {
    render(<ListenTab lesson={LESSON} cache={undefined} />);
    expect(screen.getByText(/先不看文本听一遍/)).toBeTruthy();

    cleanup();
    render(<ListenTab lesson={LESSON} cache={undefined} />);
    expect(screen.queryByText(/先不看文本听一遍/)).toBeNull();
  });

  it('本机存不下（隐私模式）也不会变成每次都说 —— 读不到就当说过了', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    });
    render(<ListenTab lesson={LESSON} cache={undefined} />);
    expect(screen.queryByText(/先不看文本听一遍/)).toBeNull();
  });
});
