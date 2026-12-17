// 这一课的「⋯」（§12.26 / §12.28）。
//
// 变更 98 之前它在课程页的页头里，挨着那行大标题。三页结构把课名挪进了顶栏（它同时是换课的按钮），
// 这个菜单跟着搬上去 —— 内容一条没变：切句 / 译文 / 笔记 / 对齐 / 素材，都是「不是今天要练的那一下」。

import { useEffect, useRef } from 'react';
import { href, type LessonTab } from '@/app/router';
import { useLessonStore } from '@/state/useLessonStore';
import { translationCoverage } from '@/lesson/translation';
import { formatBytes, formatTime } from './ui';
import { MoreIcon } from './controlIcons';
import type { Lesson } from '@/types/models';

export function LessonMenu({ lesson, tab }: { lesson: Lesson; tab: LessonTab }) {
  const menuRef = useRef<HTMLDetailsElement>(null);
  const cache = useLessonStore((s) => s.caches[lesson.id]);
  const close = () => menuRef.current?.removeAttribute('open');

  // 点别处收起。<details> 自己不做这件事。不能用一层 `fixed inset-0` 的透明层：
  // 顶栏有 backdrop-blur，backdrop-filter 会让 fixed 子元素以顶栏为包含块，那层只盖得住顶栏本身。
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const el = menuRef.current;
      if (el?.open && !el.contains(e.target as Node)) el.removeAttribute('open');
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, []);

  const coverage = translationCoverage(lesson.sentences);
  const usable = lesson.sentences.filter((s) => !s.excluded);
  const timedCount = usable.filter((s) => s.startTime !== undefined).length;
  const noteLines = lesson.notes?.trim() ? lesson.notes.trim().split(/\n+/).length : 0;

  const items: Array<{ tab: LessonTab; label: string; note: string }> = [
    { tab: 'sentences', label: '切句', note: `${lesson.sentences.length} 句 · 合并、拆分、排除非朗读段落` },
    {
      tab: 'translation',
      label: '译文',
      note:
        coverage.translated > 0
          ? `${coverage.total} 句里 ${coverage.translated} 句有中文`
          : '在外面译好，按编号粘回来',
    },
    { tab: 'notes', label: '笔记', note: noteLines > 0 ? `${noteLines} 行` : '这一课的要点，自己写' },
    { tab: 'align', label: '对齐', note: `已对齐 ${timedCount} / ${usable.length} 句` },
  ];

  return (
    <details ref={menuRef} className="relative shrink-0">
      <summary
        aria-label="这一课的更多操作"
        className="flex size-11 cursor-pointer list-none items-center justify-center rounded-full text-muted hover:bg-sunken hover:text-ink"
      >
        <MoreIcon className="size-5" />
      </summary>
      {/* 一张浮起来的卡，里面每一项是一颗圆角块（§12.30），而不是贴边的整行 —— 跟换课那张表同一个手感。 */}
      <div className="absolute right-0 z-50 mt-1.5 w-64 space-y-0.5 rounded-box border border-line bg-raised p-1.5 shadow-lg">
        {items.map((item) => (
          <a
            key={item.tab}
            href={href({ name: 'lesson', lessonId: lesson.id, tab: item.tab })}
            onClick={close}
            aria-current={tab === item.tab ? 'page' : undefined}
            className={`block rounded-ctl px-3 py-2.5 text-ui hover:bg-sunken ${tab === item.tab ? 'bg-accent-soft text-accent' : 'text-ink'}`}
          >
            {item.label}
            <span className="block text-note text-faint">{item.note}</span>
          </a>
        ))}
        <a href={href({ name: 'cache' })} onClick={close} className="block rounded-ctl px-3 py-2.5 text-ui text-ink hover:bg-sunken">
          素材
          <span className="block text-note text-faint">
            {lesson.audioDuration ? `音频 ${formatTime(lesson.audioDuration, 0)}` : '没有音频'}
            {cache?.audioBytes ? ` · ${formatBytes(cache.audioBytes)}` : ''}
          </span>
        </a>
      </div>
    </details>
  );
}
