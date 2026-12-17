// 换课（§12.28 第 3 条）：顶栏的课名就是这个开关，点开是一张从底部升起的表。
//
// 为什么不是回到课程列表：三页结构里「课程」不再是一页 —— 每天打开就是在练，
// 换一课是练习中途的一个动作，不该把人带离练习。表里按来源分组（与课程管理同一套
// groupLessons），当前这一课所在的组默认展开；最后一行「管理课程…」才去课程管理。
//
// 换课**保留当前标签**：在跟读页换课，落到的是新课的跟读。

import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { href, navigate, type LessonTab } from '@/app/router';
import { setCurrentLessonId } from '@/app/currentLesson';
import { useLessonStore } from '@/state/useLessonStore';
import { groupLessons } from '@/pages/LessonsPage';
import type { Lesson } from '@/types/models';

export function LessonPicker({
  currentId,
  tab,
  onClose,
}: {
  currentId: string | null;
  tab: LessonTab;
  onClose: () => void;
}) {
  const lessons = useLessonStore((s) => s.lessons);
  const { ungrouped, groups } = groupLessons(lessons);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const pick = (lesson: Lesson) => {
    setCurrentLessonId(lesson.id);
    onClose();
    // 课程页之外的分页（切句、译文…）换课时退回通听：那几页是「这一课」的准备工作，
    // 换了课还停在别人家的切句页上没有意义。
    const keep = tab === 'listen' || tab === 'shadowing' ? tab : 'listen';
    navigate({ name: 'lesson', lessonId: lesson.id, tab: keep });
  };

  const row = (lesson: Lesson) => (
    <li key={lesson.id}>
      <button
        type="button"
        onClick={() => pick(lesson)}
        aria-current={lesson.id === currentId ? 'true' : undefined}
        className={`flex min-h-11 w-full items-center px-4 py-2 text-left text-ui hover:bg-sunken ${
          lesson.id === currentId ? 'font-medium text-accent' : 'text-ink'
        }`}
      >
        <span className="min-w-0 flex-1 truncate">{lesson.title}</span>
      </button>
    </li>
  );

  // 挂到 body 上：它是从顶栏里打开的，而顶栏的 backdrop-blur 会把 fixed 子元素的包含块
  // 换成顶栏自己 —— 不出去的话这张表只有顶栏那么高。
  return createPortal(
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="换一课">
      <div className="absolute inset-0 bg-ink/30" onClick={onClose} />
      <div className="app-bottom-safe absolute inset-x-0 bottom-0 mx-auto flex max-h-[75dvh] max-w-2xl flex-col rounded-t-box border border-line bg-raised shadow-lg">
        <div className="flex items-center justify-between px-4 pt-3 pb-2">
          <h2 className="text-ui font-semibold">换一课</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="flex size-11 items-center justify-center rounded-ctl text-muted hover:bg-sunken"
          >
            <span aria-hidden className="text-title leading-none">
              ×
            </span>
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto pb-2">
          {ungrouped.length > 0 && <ul>{ungrouped.map(row)}</ul>}
          {groups.map(([name, list]) => (
            <details key={name} open={list.some((l) => l.id === currentId)} className="border-t border-line">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-4 text-note text-muted">
                <span className="min-w-0 flex-1 truncate">{name}</span>
                <span className="tnum">{list.length}</span>
              </summary>
              <ul>{list.map(row)}</ul>
            </details>
          ))}
          <a
            href={href({ name: 'lessons' })}
            onClick={onClose}
            className="flex min-h-11 items-center border-t border-line px-4 text-ui text-muted hover:bg-sunken"
          >
            管理课程…
          </a>
        </div>
      </div>
    </div>,
    document.body,
  );
}
