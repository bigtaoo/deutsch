// initNativeShell 的启动顺序（§0 变更 95）。要钉住的只有一件事：
// **状态栏那次过桥调用不回来，回前台的钩子照样挂得上**。
// 它原来排在 `StatusBar.setStyle()` 后面 —— 那次调用没有死线，而「过桥调用永远不 settle」
// 在这个 iOS 壳上真实发生过（变更 50/59）。挂不上的症状是「手机只在冷启动时拉」。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const addListener = vi.fn(async (_event: string, _handler: () => void) => ({ remove: async () => {} }));
const setStyle = vi.fn(() => new Promise<void>(() => {})); // 永远不回来
const hide = vi.fn(async () => {});

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios' },
}));
vi.mock('@capacitor/status-bar', () => ({ StatusBar: { setStyle }, Style: { Light: 'LIGHT' } }));
vi.mock('@capacitor/app', () => ({ App: { addListener, exitApp: vi.fn() } }));
vi.mock('@capacitor/splash-screen', () => ({ SplashScreen: { hide } }));

const { initNativeShell } = await import('./native');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout'] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('initNativeShell（§0 变更 95）', () => {
  it('状态栏 setStyle 永远不回来：resume 照样挂上，回前台照样触发', async () => {
    const onResume = vi.fn();
    initNativeShell({ onResume });
    await vi.waitFor(() => expect(addListener).toHaveBeenCalledWith('resume', expect.any(Function)));
    expect(setStyle).toHaveBeenCalled();

    const handler = addListener.mock.calls.find(([event]) => event === 'resume')![1];
    handler();
    expect(onResume).toHaveBeenCalledTimes(1);
  });

  it('同样的情况下，五秒兜底照样把启动图关掉', async () => {
    initNativeShell({});
    await vi.waitFor(() => expect(setStyle).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(5000);
    await vi.waitFor(() => expect(hide).toHaveBeenCalled());
  });
});
