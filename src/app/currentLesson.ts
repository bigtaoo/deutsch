// 「当前这一课」（SPEC §12.28，变更 98）。
//
// 三页结构里，通听与跟读两个标签都指向**同一课** —— 最后一次打开的那一课。
// 它是一个全局状态，可它只是「这台设备上我正在练哪一课」：记在本机 localStorage，
// 不进设置、不同步。两台设备上正在练的可以不是同一课，同步它只会让一台设备
// 莫名其妙地换掉另一台正在练的课。

import { useSyncExternalStore } from 'react';

const KEY = 'deutsch.currentLesson';

const listeners = new Set<() => void>();
let cached: string | null | undefined;

function read(): string | null {
  if (cached !== undefined) return cached;
  try {
    cached = localStorage.getItem(KEY);
  } catch {
    cached = null;
  }
  return cached;
}

export function getCurrentLessonId(): string | null {
  return read();
}

/** 打开一课就调它；`null` 用于当前课被删掉之后。 */
export function setCurrentLessonId(id: string | null): void {
  if (read() === id) return;
  cached = id;
  try {
    if (id === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, id);
  } catch {
    // 存不下（隐私模式）：这次会话里照样记着（cached）。
  }
  for (const listener of listeners) listener();
}

/** 只给测试用：localStorage 在用例之间被清空时，模块里的缓存也要跟着忘。 */
export function resetCurrentLessonForTests(): void {
  cached = undefined;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useCurrentLessonId(): string | null {
  return useSyncExternalStore(subscribe, read, () => null);
}
