// 盲听音频条上的「上一句 / 下一句」（§12.28）落在哪。
// 「上一句」照所有播放器的上一首：这一句播了超过 1.5 秒先回到这一句开头。

import { describe, expect, it } from 'vitest';
import { nextLineStart, prevLineStart } from './blindListen';
import type { KaraokeLine } from '@/lesson/karaoke';

function line(index: number, start: number | null, end = (start ?? 0) + 4, excluded = false): KaraokeLine {
  return {
    index,
    text: `s${index}`,
    excluded,
    range: start === null ? null : { start, end },
    tokens: [],
    hasWords: false,
  };
}

const LINES = [line(0, 0), line(1, 5), line(2, 10), line(3, 15)];

describe('prevLineStart', () => {
  it('这一句才开头（≤ 1.5 秒）→ 上一句的开头', () => {
    expect(prevLineStart(LINES, 10.8)).toBe(5);
  });

  it('这一句已经播了一会儿 → 先回到这一句的开头', () => {
    expect(prevLineStart(LINES, 12)).toBe(10);
  });

  it('第一句里怎么按都是 0；第一句之前也是 0', () => {
    expect(prevLineStart(LINES, 0.4)).toBe(0);
    expect(prevLineStart(LINES, 3)).toBe(0);
    expect(prevLineStart([line(0, 2)], 1)).toBe(0);
  });

  it('排除句与没时间戳的句子不算落点', () => {
    const lines = [line(0, 0), line(1, 5, 9, true), line(2, null), line(3, 10)];
    expect(prevLineStart(lines, 10.5)).toBe(0);
  });

  it('输入不按时间排也照样对', () => {
    expect(prevLineStart([LINES[2]!, LINES[0]!, LINES[1]!], 10.5)).toBe(5);
  });
});

describe('nextLineStart', () => {
  it('下一句的开头', () => {
    expect(nextLineStart(LINES, 6)).toBe(10);
  });

  it('正好停在某句开头时跳到再下一句，不原地不动', () => {
    expect(nextLineStart(LINES, 10)).toBe(15);
  });

  it('最后一句里返回 null：不绕回开头', () => {
    expect(nextLineStart(LINES, 16)).toBeNull();
  });

  it('跳过排除句', () => {
    const lines = [line(0, 0), line(1, 5, 9, true), line(2, 10)];
    expect(nextLineStart(lines, 1)).toBe(10);
  });
});
