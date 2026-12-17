// 盲听（§12.28）要的两样东西：「现在是哪一句」的按句订阅，和音频条上的「上一句 / 下一句」。

import { useEffect, useState } from 'react';
import { audioPlayer } from '@/audio/player';
import { activeAt, type KaraokeLine } from '@/lesson/karaoke';

/**
 * 当前句的 Sentence.index。**按句**订阅：播放位置每帧都在变，可这个数一句才变一次 ——
 * setState 收到同一个值时 React 不重渲染，于是盲听那一档一句只渲染一次（变更 93 的那条账）。
 */
export function useActiveLine(lines: KaraokeLine[]): number | null {
  const [line, setLine] = useState<number | null>(() => activeAt(lines, audioPlayer.currentTime)?.line ?? null);
  useEffect(() => {
    setLine(activeAt(lines, audioPlayer.currentTime)?.line ?? null);
    return audioPlayer.subscribe((t) => setLine(activeAt(lines, t)?.line ?? null));
  }, [lines]);
  return line;
}

/** 能播的句子的起点，升序。排除句与没时间戳的句子不算。 */
function starts(lines: readonly KaraokeLine[]): number[] {
  return lines
    .filter((l) => l.range && !l.excluded)
    .map((l) => l.range!.start)
    .sort((a, b) => a - b);
}

/**
 * 「上一句」的落点。跟所有播放器的上一首一样：这一句已经播了一会儿（> 1.5 秒），
 * 先回到这一句的开头；刚开头才跳到上一句。没有可播的句子时回到 0。
 */
export function prevLineStart(lines: readonly KaraokeLine[], time: number): number {
  const list = starts(lines);
  let current = -1;
  for (let i = 0; i < list.length; i++) if (list[i] <= time) current = i;
  if (current < 0) return 0;
  if (time - list[current] > 1.5 || current === 0) return list[current];
  return list[current - 1];
}

/** 「下一句」的落点；已经是最后一句时返回 null（键按了不动，不绕回开头）。 */
export function nextLineStart(lines: readonly KaraokeLine[], time: number): number | null {
  for (const start of starts(lines)) if (start > time + 0.05) return start;
  return null;
}
