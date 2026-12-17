// 变更 100 / §12.30：播放条重排 —— 进度条单独一行、时间码分坐两端；
// 下面一行左循环、中间「上一句 · 播放 · 下一句」、右变速。
// 守的是换长相之后名字和行为没丢：e2e 按「播放 / 暂停 / 循环：…」找按钮，
// 变速只改 playbackRate 不重启当前句（FR-6.3）。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AudioBar } from './AudioBar';
import { audioPlayer } from '@/audio/player';
import { resetLoopModeForTest } from '@/pages/lesson/loop';

let audioEl: HTMLAudioElement;
vi.mock('@/audio/player', () => ({
  audioPlayer: {
    subscribe: () => () => {},
    element: () => audioEl,
    play: vi.fn(async () => {}),
    pause: vi.fn(),
    seek: vi.fn(),
    setRate: vi.fn(),
    duration: 120,
    currentTime: 30,
  },
}));

// jsdom 在这套配置下不给 localStorage（opaque origin），循环档位存在这里。
const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
});

const READY = { status: 'ready', error: null, duration: 120 } as const;

beforeEach(() => {
  audioEl = document.createElement('audio');
  store.clear();
  resetLoopModeForTest();
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('AudioBar', () => {
  it('进度条两端是时间码；已放过的比例写进 --seek，给轨道上色用', () => {
    render(<AudioBar audio={READY} rate={1} onRateChange={() => {}} />);
    const seek = screen.getByRole('slider', { name: '进度' });
    expect(seek.style.getPropertyValue('--seek')).toBe('25%');
    expect(screen.getByText('0:30.0')).toBeTruthy();
    expect(screen.getByText('2:00')).toBeTruthy();
    fireEvent.change(seek, { target: { value: '60' } });
    expect(audioPlayer.seek).toHaveBeenCalledWith(60);
  });

  it('播放键是一颗只有图标的圆键：名字是「播放」，放起来之后变「暂停」', () => {
    render(<AudioBar audio={READY} rate={1} onRateChange={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: '播放' }));
    expect(audioPlayer.play).toHaveBeenCalled();

    act(() => {
      audioEl.dispatchEvent(new Event('play'));
    });
    fireEvent.click(screen.getByRole('button', { name: '暂停' }));
    expect(audioPlayer.pause).toHaveBeenCalled();
  });

  it('音频没好：播放键点不动，悬停提示说为什么', () => {
    render(<AudioBar audio={{ status: 'missing', error: null, duration: 0 }} rate={1} onRateChange={() => {}} />);
    const play = screen.getByRole('button', { name: '播放' });
    expect(play).toBeDisabled();
    expect(play).toHaveAttribute('title', '本机没有这一课的音频（素材未下载）');
  });

  it('上一句 / 下一句只在给了回调时出现', () => {
    const onPrev = vi.fn();
    const { rerender } = render(<AudioBar audio={READY} rate={1} onRateChange={() => {}} />);
    expect(screen.queryByRole('button', { name: '上一句' })).toBeNull();
    rerender(<AudioBar audio={READY} rate={1} onRateChange={() => {}} onPrev={onPrev} onNext={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: '上一句' }));
    expect(onPrev).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '下一句' })).toBeTruthy();
  });

  it('循环键三档轮换；关着时只是一个图标，开着时旁边写出是哪一档', () => {
    render(<AudioBar audio={READY} rate={1} onRateChange={() => {}} loop />);
    const off = screen.getByRole('button', { name: '循环：不循环' });
    expect(off.textContent).toBe('');
    fireEvent.click(off);
    expect(screen.getByRole('button', { name: '循环：本课循环' }).textContent).toBe('本课');
    fireEvent.click(screen.getByRole('button', { name: '循环：本课循环' }));
    expect(screen.getByRole('button', { name: '循环：顺播本组' }).textContent).toBe('本组');
    fireEvent.click(screen.getByRole('button', { name: '循环：顺播本组' }));
    expect(screen.getByRole('button', { name: '循环：不循环' })).toBeTruthy();
  });

  it('不要循环键的地方（跟读）就不画', () => {
    render(<AudioBar audio={READY} rate={1} onRateChange={() => {}} />);
    expect(screen.queryByRole('button', { name: /^循环：/ })).toBeNull();
  });

  it('变速是一组分段：当前那档按下；点别的档只改 playbackRate 并回报（FR-6.3）', () => {
    const onRateChange = vi.fn();
    render(<AudioBar audio={READY} rate={1} onRateChange={onRateChange} />);
    const group = screen.getByRole('group', { name: '变速' });
    expect(group.querySelectorAll('button')).toHaveLength(4);
    expect(screen.getByRole('button', { name: '1.0×' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: '0.85×' }));
    expect(audioPlayer.setRate).toHaveBeenCalledWith(0.85);
    expect(onRateChange).toHaveBeenCalledWith(0.85);
    expect(audioPlayer.seek).not.toHaveBeenCalled();
  });

  it('窄屏的变速是一颗轮换键：写着当前倍速，点一下换下一档，到头回最慢', () => {
    const onRateChange = vi.fn();
    const { rerender } = render(<AudioBar audio={READY} rate={1} onRateChange={onRateChange} />);
    fireEvent.click(screen.getByRole('button', { name: '变速：1.0×' }));
    expect(audioPlayer.setRate).toHaveBeenCalledWith(1.2);
    expect(onRateChange).toHaveBeenCalledWith(1.2);
    rerender(<AudioBar audio={READY} rate={1.2} onRateChange={onRateChange} />);
    fireEvent.click(screen.getByRole('button', { name: '变速：1.2×' }));
    expect(onRateChange).toHaveBeenLastCalledWith(0.7);
  });
});
