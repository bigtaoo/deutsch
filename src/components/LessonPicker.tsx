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
import { ChevronDownIcon, CloseIcon } from './controlIcons';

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
        className={`flex min-h-11 w-full items-center gap-3 rounded-ctl px-3 py-2 text-left text-ui transition-colors ${
          lesson.id === currentId ? 'bg-accent-soft font-medium text-accent' : 'text-ink hover:bg-sunken'
        }`}
      >
        <span className="min-w-0 flex-1 truncate">{lesson.title}</span>
        {lesson.id === currentId && <span aria-hidden className="shrink-0 text-note">在练</span>}
      </button>
    </li>
  );

  // 挂到 body 上：它是从顶栏里打开的，而顶栏的 backdrop-blur 会把 fixed 子元素的包含块
  // 换成顶栏自己 —— 不出去的话这张表只有顶栏那么高。
  return createPortal(
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="换一课">
      <div className="absolute inset-0 bg-ink/30" onClick={onClose} />
      {/* §12.30：上沿一根抓手、组是圆角块、正在练的那一课坐进浅色底。桌面上同一张表，
          只是宽度收到 max-w-2xl —— 不为桌面另做一个下拉。 */}
      <div className="app-bottom-safe absolute inset-x-0 bottom-0 mx-auto flex max-h-[75dvh] max-w-2xl flex-col rounded-t-2xl border border-line bg-raised shadow-lg">
        <span aria-hidden className="mx-auto mt-2 h-1 w-10 rounded-full bg-line-strong" />
        <div className="flex items-center justify-between pt-1 pr-2 pb-1 pl-5">
          <h2 className="text-title font-semibold">换一课</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="flex size-11 items-center justify-center rounded-full text-muted hover:bg-sunken hover:text-ink"
          >
            <CloseIcon className="size-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-2">
          {ungrouped.length > 0 && <ul className="space-y-0.5">{ungrouped.map(row)}</ul>}
          {groups.map(([name, list]) => (
            <details key={name} open={list.some((l) => l.id === currentId)} className="group/g">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-ctl px-3 text-note font-medium text-muted hover:bg-sunken">
                <ChevronDownIcon className="size-4 shrink-0 -rotate-90 transition-transform group-open/g:rotate-0" />
                <span className="min-w-0 flex-1 truncate">{name}</span>
                <span className="tnum rounded-full bg-sunken px-2 leading-5">{list.length}</span>
              </summary>
              <ul className="space-y-0.5 pl-4">{list.map(row)}</ul>
            </details>
          ))}
          <a
            href={href({ name: 'lessons' })}
            onClick={onClose}
            className="mt-1 flex min-h-11 items-center justify-center rounded-full text-ui text-muted ring-1 ring-line ring-inset hover:bg-sunken hover:text-ink"
          >
            管理课程…
          </a>
        </div>
      </div>
    </div>,
    document.body,
  );
}
