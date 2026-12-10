// SyncChip —— 头部那个同步状态芯片（SPEC §12.3.1）。这里钉住 §0 变更 95 加的三件事：
//   · 浮层里的时刻精确到分钟 ——「今天」回答不了「电脑上 14:31 加的课之后，这台拉过没有」；
//   · 「现在拉一次」任何时候都在（登录了的话），不必等系统发事件、也不必把 App 划掉重开；
//   · 拉取正在跑 / 上次为什么没拉成，点开就看得见。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const syncNow = vi.fn(async (_options?: { force?: boolean }) => {});
vi.mock('@/sync/trigger', () => ({ syncNow: (options?: { force?: boolean }) => syncNow(options) }));

const { useSyncStore } = await import('@/state/useSyncStore');
const { SyncChip, clock } = await import('./SyncChip');

const NOW = new Date(2026, 11, 10, 15, 0).getTime();

function at(month: number, day: number, hours: number, minutes: number): number {
  return new Date(2026, month - 1, day, hours, minutes).getTime();
}

describe('clock：精确到分钟，按日历日说「今天 / 昨天」', () => {
  it('从未', () => {
    expect(clock(null, NOW)).toBe('从未');
  });

  it('今天 → 今天 HH:MM（补零）', () => {
    expect(clock(at(12, 10, 9, 5), NOW)).toBe('今天 09:05');
    expect(clock(at(12, 10, 0, 0), NOW)).toBe('今天 00:00');
  });

  it('昨天 → 按日历日，而不是「24 小时之内」：昨晚 23:59 不是「今天」', () => {
    expect(clock(at(12, 9, 23, 59), NOW)).toBe('昨天 23:59');
    expect(clock(at(12, 9, 0, 1), NOW)).toBe('昨天 00:01');
  });

  it('更早 → 几月几日 HH:MM，括号里补一句几天前', () => {
    expect(clock(at(12, 7, 21, 40), NOW)).toBe('12月7日 21:40（3 天前）');
  });

  it('跨年也按日历日算', () => {
    const newYear = new Date(2027, 0, 1, 8, 0).getTime();
    expect(clock(new Date(2026, 11, 31, 22, 15).getTime(), newYear)).toBe('昨天 22:15');
  });
});

describe('芯片浮层', () => {
  const refreshStatus = vi.fn(async () => {});

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    useSyncStore.setState({
      status: 'signed-in',
      account: { email: 'me@example.test' } as never,
      lastSuccessAt: at(12, 10, 14, 32),
      lastPullAt: at(12, 7, 21, 40),
      pendingCount: 0,
      errorMessage: null,
      pullRunningSince: null,
      pullError: null,
      pullErrorAt: null,
      refreshStatus,
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  function open() {
    render(<SyncChip />);
    fireEvent.click(screen.getByRole('button', { expanded: false }));
  }

  it('上次推送 / 上次拉取写到分钟', () => {
    open();
    expect(screen.getByText('今天 14:32')).toBeTruthy();
    expect(screen.getByText('12月7日 21:40（3 天前）')).toBeTruthy();
  });

  it('「现在拉一次」在一切正常、没有待推送时也在 —— 点了就强制同步一次', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: '现在拉一次' }));
    expect(syncNow).toHaveBeenCalledWith({ force: true });
  });

  it('正在拉：那一行说「正在拉取…」，按钮按不下去（不叠第二趟）', () => {
    useSyncStore.setState({ pullRunningSince: NOW - 2_000 });
    open();
    expect(screen.getByText('正在拉取…')).toBeTruthy();
    expect((screen.getByRole('button', { name: '现在拉一次' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('上次没拉成：说出时刻与原因', () => {
    useSyncStore.setState({ pullError: '服务器 60 秒没有回应', pullErrorAt: at(12, 10, 14, 50) });
    open();
    expect(screen.getByText('今天 14:50 没拉成：服务器 60 秒没有回应')).toBeTruthy();
  });

  it('正在拉的时候不再挂着上一次的失败 —— 那句话已经不一定对了', () => {
    useSyncStore.setState({
      pullRunningSince: NOW,
      pullError: '连不上服务器（离线？）',
      pullErrorAt: at(12, 10, 14, 50),
    });
    open();
    expect(screen.queryByText(/没拉成/)).toBeNull();
  });

  it('没登录：没有「现在拉一次」—— 拉不了的按钮不摆出来', () => {
    useSyncStore.setState({ status: 'signed-out', account: null });
    open();
    expect(screen.queryByRole('button', { name: '现在拉一次' })).toBeNull();
  });
});
