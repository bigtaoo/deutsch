// 「当前这一课」（§12.28）：本机记住、不同步；写同一个值不吵醒订阅者。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCurrentLessonId, resetCurrentLessonForTests, setCurrentLessonId } from './currentLesson';

let map: Map<string, string>;

beforeEach(() => {
  map = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  });
  resetCurrentLessonForTests();
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetCurrentLessonForTests();
});

describe('currentLesson', () => {
  it('没记过 → null', () => {
    expect(getCurrentLessonId()).toBeNull();
  });

  it('记进 localStorage，重新读（模拟刷新）还在', () => {
    setCurrentLessonId('l7');
    expect(map.get('deutsch.currentLesson')).toBe('l7');
    resetCurrentLessonForTests();
    expect(getCurrentLessonId()).toBe('l7');
  });

  it('null 会把记录删掉', () => {
    setCurrentLessonId('l7');
    setCurrentLessonId(null);
    expect(map.has('deutsch.currentLesson')).toBe(false);
    expect(getCurrentLessonId()).toBeNull();
  });

  it('localStorage 抛（隐私模式）：这次会话里照样记着，不往外扔', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('SecurityError');
      },
      removeItem: () => {},
    });
    resetCurrentLessonForTests();
    expect(getCurrentLessonId()).toBeNull();
    expect(() => setCurrentLessonId('l1')).not.toThrow();
    expect(getCurrentLessonId()).toBe('l1');
  });
});
