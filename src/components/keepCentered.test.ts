// §12.27「跟读时当前句一直居中」的判据。
//
// 这里只测数字那一半：jsdom 没有布局，`getBoundingClientRect()` 恒为 0，
// 所以「真的滚没滚到中间」只有真浏览器说得准（那条在 e2e/shadowing.spec.ts 里）。
// 拆出 `needsCentering` 的意义正在这儿 —— 偏多少算偏，是可以脱开 DOM 验的。

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bottomInsetPx,
  centerIfNeeded,
  centeringDelta,
  keepCentered,
  needsCentering,
} from './keepCentered';

afterEach(() => vi.unstubAllGlobals());

describe('needsCentering', () => {
  const VH = 800;

  it('正好在中间：不滚 —— 每句都滚会抖', () => {
    expect(needsCentering({ top: 350, height: 100 }, VH)).toBe(false);
  });

  it('偏出容差才滚（容差之内仍算正好）', () => {
    // 中心 400 是正中；容差 80 → 中心落在 320~480 之间都不动。
    expect(needsCentering({ top: 420, height: 100 }, VH)).toBe(false);
    expect(needsCentering({ top: 560, height: 100 }, VH)).toBe(true);
  });

  it('被顶出屏幕上方：滚', () => {
    expect(needsCentering({ top: -200, height: 100 }, VH)).toBe(true);
  });

  it('底部浮层算进去 —— 否则手机上会把卡片推到播放条底下', () => {
    // 浮层 200px → 可视区只剩 600，正中是 300。卡片中心 400 原本是正中，现在偏了 100。
    expect(needsCentering({ top: 350, height: 100 }, VH)).toBe(false);
    expect(needsCentering({ top: 350, height: 100 }, VH, 200)).toBe(true);
  });

  it('比可视区还高的长句：只要求开头露出来，不强行居中（居中会把开头推出去）', () => {
    // 高 900 > 可视 800：顶部在 0~200 之间算好。
    expect(needsCentering({ top: 10, height: 900 }, VH)).toBe(false);
    expect(needsCentering({ top: -300, height: 900 }, VH)).toBe(true);
    expect(needsCentering({ top: 500, height: 900 }, VH)).toBe(true);
  });

  it('可视区被浮层吃光时不动 —— 算出负数再去滚只会乱跳', () => {
    expect(needsCentering({ top: 0, height: 100 }, 100, 300)).toBe(false);
  });
});

describe('bottomInsetPx', () => {
  it('读得出 --bottom-inset', () => {
    document.documentElement.style.setProperty('--bottom-inset', '72px');
    expect(bottomInsetPx()).toBe(72);
    document.documentElement.style.removeProperty('--bottom-inset');
  });

  it('没设过就是 0，不是 NaN —— NaN 会让后面的比较全部变成 false', () => {
    document.documentElement.style.removeProperty('--bottom-inset');
    expect(bottomInsetPx()).toBe(0);
  });
});

describe('centeringDelta', () => {
  const VH = 800;

  it('按扣掉底部浮层的可视区居中，不是按整个视口（变更 96）', () => {
    // 浮层 200 → 可视 600、正中 300。卡片中心在 400 → 要往下滚 100。
    expect(centeringDelta({ top: 350, height: 100 }, VH, 200)).toBe(100);
    // 不扣浮层的话会以为正好（scrollIntoView 的算法）—— 这正是 CI 偏 145px 的成因。
    expect(centeringDelta({ top: 350, height: 100 }, VH, 0)).toBe(0);
  });

  it('被顶出上方：往上滚（负数）', () => {
    expect(centeringDelta({ top: -500, height: 100 }, VH)).toBe(-850);
  });

  it('长句只把开头放到上沿附近 —— 落点要满足 needsCentering，不然下一帧又要滚', () => {
    const box = { top: 500, height: 900 };
    const delta = centeringDelta(box, VH);
    expect(needsCentering({ top: box.top - delta, height: box.height }, VH)).toBe(false);
  });

  it('滚完之后 needsCentering 说「不用再滚」—— 不会来回抖', () => {
    for (const [top, inset] of [
      [-300, 0],
      [600, 95],
      [221, 95],
    ] as const) {
      const box = { top, height: 231 };
      const delta = centeringDelta(box, 480, inset);
      expect(needsCentering({ top: top - delta, height: 231 }, 480, inset)).toBe(false);
    }
  });
});

describe('centerIfNeeded', () => {
  function el(rect: { top: number; height: number }) {
    return {
      getBoundingClientRect: () => ({ top: rect.top, height: rect.height }),
    } as unknown as HTMLElement;
  }

  afterEach(() => document.documentElement.style.removeProperty('--bottom-inset'));

  it('没有元素、或这个环境没有 scrollBy：安静地什么都不做', () => {
    expect(centerIfNeeded(null)).toBe(false);
    vi.stubGlobal('scrollBy', undefined);
    expect(centerIfNeeded(el({ top: -500, height: 100 }))).toBe(false);
  });

  it('偏了就滚到中间', () => {
    vi.stubGlobal('innerHeight', 800);
    const spy = vi.fn();
    vi.stubGlobal('scrollBy', spy);
    expect(centerIfNeeded(el({ top: -500, height: 100 }))).toBe(true);
    expect(spy).toHaveBeenCalledWith({ top: -850, behavior: 'smooth' });
  });

  it('滚的量扣掉了底部浮层', () => {
    vi.stubGlobal('innerHeight', 480);
    document.documentElement.style.setProperty('--bottom-inset', '95px');
    const spy = vi.fn();
    vi.stubGlobal('scrollBy', spy);
    // 卡片中心 337，可视区 385 的正中 192.5 → 往下 145（正是 CI 上偏的那 145px）。
    expect(centerIfNeeded(el({ top: 221.5, height: 231 }))).toBe(true);
    expect(spy).toHaveBeenCalledWith({ top: 145, behavior: 'smooth' });
  });

  it('正好就不滚 —— 人可能正自己翻着看', () => {
    vi.stubGlobal('innerHeight', 800);
    const spy = vi.fn();
    vi.stubGlobal('scrollBy', spy);
    expect(centerIfNeeded(el({ top: 350, height: 100 }))).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });

  it('开了「减少动态效果」就瞬时滚，不做平滑', () => {
    vi.stubGlobal('innerHeight', 800);
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const spy = vi.fn();
    vi.stubGlobal('scrollBy', spy);
    centerIfNeeded(el({ top: -500, height: 100 }));
    expect(spy).toHaveBeenCalledWith({ top: -850, behavior: 'auto' });
  });
});

describe('keepCentered —— 滚完之后再看一眼（变更 96）', () => {
  // 一块会「跟着滚动走」的卡片：scrollBy 改 scrollY，卡片的 top 跟着反向变。
  // `stall` 模拟平滑动画被掐断在半路：前几次只走 stall 那么多就停了。
  function page(opts: { top: number; height: number; stall?: number[] }) {
    let y = 0;
    const stall = [...(opts.stall ?? [])];
    const calls: { top: number; behavior: string }[] = [];
    vi.stubGlobal('innerHeight', 800);
    vi.stubGlobal('scrollBy', (o: { top: number; behavior: string }) => {
      calls.push(o);
      const s = stall.shift();
      y += s === undefined ? o.top : s;
    });
    Object.defineProperty(window, 'scrollY', { configurable: true, get: () => y });
    const card = {
      getBoundingClientRect: () => ({ top: opts.top - y, height: opts.height }),
    } as unknown as HTMLElement;
    return { card, calls, scrollTo: (v: number) => (y = v) };
  }

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0, writable: true });
  });

  it('一次就到位：只滚一次，不补', () => {
    vi.useFakeTimers();
    const { card, calls } = page({ top: -500, height: 100 });
    keepCentered(() => card);
    vi.advanceTimersByTime(5000);
    expect(calls).toHaveLength(1);
  });

  it('平滑滚动被掐断在半路：停稳之后按同一个判据再补一次', () => {
    vi.useFakeTimers();
    // CI 上的样子：该滚 ~350，第一次只走了 14 就停了。
    const { card, calls } = page({ top: 700, height: 100, stall: [14] });
    keepCentered(() => card);
    expect(calls).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    expect(calls).toHaveLength(2);
    expect(calls[1].top).toBe(calls[0].top - 14);
    vi.advanceTimersByTime(5000);
    expect(calls).toHaveLength(2);
  });

  it('一直滚不到位：最多三次，最后一次瞬时滚，不无限追', () => {
    vi.useFakeTimers();
    const { card, calls } = page({ top: 700, height: 100, stall: [0, 0, 0, 0, 0] });
    keepCentered(() => card);
    vi.advanceTimersByTime(10000);
    expect(calls.map((c) => c.behavior)).toEqual(['smooth', 'smooth', 'auto']);
  });

  it('还在滚就不急着补：等位置停稳', () => {
    vi.useFakeTimers();
    const { card, calls, scrollTo } = page({ top: 700, height: 100, stall: [0] });
    keepCentered(() => card);
    // 动画还在走：每次量都不一样。
    for (let i = 1; i <= 5; i++) {
      scrollTo(i * 10);
      vi.advanceTimersByTime(120);
    }
    expect(calls).toHaveLength(1);
    vi.advanceTimersByTime(300);
    expect(calls).toHaveLength(2);
  });

  it('人一动手就放手 —— 他在自己翻', () => {
    vi.useFakeTimers();
    const { card, calls } = page({ top: 700, height: 100, stall: [14] });
    keepCentered(() => card);
    window.dispatchEvent(new Event('wheel'));
    vi.advanceTimersByTime(5000);
    expect(calls).toHaveLength(1);
  });

  it('取消之后不再补（换句、停止、卸载时 effect 会调它）', () => {
    vi.useFakeTimers();
    const { card, calls } = page({ top: 700, height: 100, stall: [14] });
    const cancel = keepCentered(() => card);
    cancel();
    vi.advanceTimersByTime(5000);
    expect(calls).toHaveLength(1);
  });

  it('本来就在中间：一下都不滚', () => {
    vi.useFakeTimers();
    const { card, calls } = page({ top: 350, height: 100 });
    keepCentered(() => card);
    vi.advanceTimersByTime(5000);
    expect(calls).toHaveLength(0);
  });
});
