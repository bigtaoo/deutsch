// 空 hash 落到哪一课（§12.28 第 1 条）。

import { describe, expect, it } from 'vitest';
import { pickLandingLesson } from './HomePage';
import type { Lesson } from '@/types/models';

const lesson = (id: string, createdAt: number) =>
  ({ id, title: id, source: { type: 'manual' }, sentences: [], createdAt, updatedAt: createdAt }) as unknown as Lesson;

describe('pickLandingLesson', () => {
  const lessons = [lesson('old', 1), lesson('new', 3), lesson('mid', 2)];

  it('记着的那一课还在 → 就是它', () => {
    expect(pickLandingLesson(lessons, 'old')?.id).toBe('old');
  });

  it('没记过，或记着的那一课被删了 → 最近导入的那一课', () => {
    expect(pickLandingLesson(lessons, null)?.id).toBe('new');
    expect(pickLandingLesson(lessons, 'gone')?.id).toBe('new');
  });

  it('一课都没有 → undefined（页面给空状态）', () => {
    expect(pickLandingLesson([], 'old')).toBeUndefined();
  });
});
