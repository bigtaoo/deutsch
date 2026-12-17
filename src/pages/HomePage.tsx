// 空 hash 落到哪（§12.28 第 1 条）。
//
// 三页结构没有「首页」：打开应用就是在练 —— 落到当前这一课的通听。
// 当前这一课还没定（第一次打开、或那一课被删了）就挑最近导入的那一课；
// 一课都没有才是空状态，指向导入的几个入口（平时它们在「设置 › 课程」里）。
//
// 用 replace 而不是 push：首页只是一个跳板，「后退」不该退回到它再被弹回来。

import { useEffect } from 'react';
import { href } from '@/app/router';
import { getCurrentLessonId, setCurrentLessonId } from '@/app/currentLesson';
import { useLessonStore } from '@/state/useLessonStore';
import { EmptyState } from '@/components/ui';
import type { Lesson } from '@/types/models';

/** 该落到哪一课：记着的那一课还在就是它，否则最近导入的那一课。 */
export function pickLandingLesson(lessons: readonly Lesson[], currentId: string | null): Lesson | undefined {
  const current = currentId ? lessons.find((l) => l.id === currentId) : undefined;
  if (current) return current;
  return [...lessons].sort((a, b) => b.createdAt - a.createdAt)[0];
}

export function HomePage() {
  const lessons = useLessonStore((s) => s.lessons);
  const loaded = useLessonStore((s) => s.loaded);
  const target = loaded ? pickLandingLesson(lessons, getCurrentLessonId()) : undefined;

  useEffect(() => {
    if (!target) return;
    setCurrentLessonId(target.id);
    location.replace(href({ name: 'lesson', lessonId: target.id, tab: 'listen' }));
  }, [target]);

  if (!loaded || target) return <EmptyState>加载中…</EmptyState>;

  return (
    <EmptyState>
      还没有课程。先导入一课 —— 之后打开应用就直接落在这一课的通听上。
      <div className="mt-3 flex flex-wrap justify-center gap-2">
        <a className="rounded-ctl bg-accent px-3 py-1.5 text-ui text-accent-ink" href={href({ name: 'sources' })}>
          从 DW 导入
        </a>
        <a className="rounded-ctl border border-line-strong px-3 py-1.5 text-ui text-ink" href={href({ name: 'import-book' })}>
          导入教材
        </a>
        <a className="rounded-ctl border border-line-strong px-3 py-1.5 text-ui text-ink" href={href({ name: 'import' })}>
          手动导入
        </a>
      </div>
      <p className="mt-3 text-note text-faint">这几个入口平时在「设置 › 课程」里。</p>
    </EmptyState>
  );
}
