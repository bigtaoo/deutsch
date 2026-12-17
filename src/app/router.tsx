// 极薄的 hash 路由。不引 react-router：这个应用一共十来个页面、没有嵌套布局、
// 没有 loader/action 需求，一个 hashchange 订阅就够了。hash 而非 history 路由，
// 是因为部署在静态托管上（§2.5），不想为 SPA fallback 再配一层规则。

import { useCallback, useEffect, useSyncExternalStore } from 'react';

export type Route =
  /** 空 hash：落到「当前这一课」的通听（§12.28 第 1 条）；一课都没有时是空状态。 */
  | { name: 'home' }
  /** 课程管理（§12.28：从设置进，不再是首页）。 */
  | { name: 'lessons' }
  | { name: 'import' }
  | { name: 'import-book' }
  | { name: 'sources' }
  | { name: 'lesson'; lessonId: string; tab: LessonTab }
  | { name: 'vocab' }
  | { name: 'drill' }
  | { name: 'cache' }
  | { name: 'record' }
  /** 设置。`page` 缺省是第一层那张入口列表；带上就是某一个二级页（§12.31）。 */
  | { name: 'settings'; page?: SettingsPage };

/**
 * 设置的二级页（§12.31，变更 101）。第一层只是一张入口列表，每个入口一页；
 * 课程那一组（课程管理、导入、素材…）本来就是独立页，不在这里。
 */
export const SETTINGS_PAGES = ['study', 'account', 'appearance', 'dict', 'align', 'storage', 'version'] as const;
export type SettingsPage = (typeof SETTINGS_PAGES)[number];

export const SETTINGS_PAGE_LABELS: Record<SettingsPage, string> = {
  study: '学习参数',
  account: '账号与备份',
  appearance: '外观',
  dict: '词典',
  align: '对齐后端',
  storage: '本机存储',
  version: '版本与诊断',
};

/**
 * 一课的所有 tab。**顺序就是真实动线**（§12.6）：通听 → 跟读。
 * 学词、听写两个 tab 在变更 84 下线；旧深链接落到通听（见 parse）。
 *
 * 「标注」那一页在 FR-15 之后去掉了：时间戳一律由自动对齐给（导入后立刻跑），
 * 状态与重跑入口在课程页头部的 AlignStatus 里。
 */
export const LESSON_TABS = [
  'listen',
  'shadowing',
  'sentences',
  'translation',
  'notes',
  'align',
] as const;
export type LessonTab = (typeof LESSON_TABS)[number];

/**
 * 每天要走的那两个。`sentences` 和 `translation` **不在其中** —— 两者都是一次性的
 * 准备工作（§12.6 / §12.9），收在课程页头部的「⋯」里。
 *
 * 以前五个 tab 平级排着，而且落地页就是 `sentences`：打开一课的默认状态是
 * 「编辑模式」，不是「能练」。切句现在收进课程页头部的「⋯」，深链接照旧有效。
 */
export const PRACTICE_TABS = ['listen', 'shadowing'] as const;

export const DEFAULT_LESSON_TAB: LessonTab = 'listen';

export const LESSON_TAB_LABELS: Record<LessonTab, string> = {
  listen: '通听',
  shadowing: '跟读',
  sentences: '切句',
  translation: '译文',
  notes: '笔记',
  align: '对齐',
};

function parse(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  switch (parts[0]) {
    case undefined:
      return { name: 'home' };
    case 'lessons':
      return { name: 'lessons' };
    case 'import':
      return { name: 'import' };
    case 'import-book':
      return { name: 'import-book' };
    case 'sources':
      return { name: 'sources' };
    case 'vocab':
      return { name: 'vocab' };
    case 'review':
      // 复习页在变更 84 下线：旧书签落到单词页（今天该做的词都在那里）。
      return { name: 'vocab' };
    case 'drill':
      return { name: 'drill' };
    case 'cache':
      return { name: 'cache' };
    case 'record':
      return { name: 'record' };
    case 'settings': {
      const page = parts[1] as SettingsPage | undefined;
      // 不认识的二级页落回第一层，不落回首页 —— 人想去的显然是设置。
      return page && SETTINGS_PAGES.includes(page) ? { name: 'settings', page } : { name: 'settings' };
    }
    case 'lesson': {
      const tab = parts[2] as LessonTab | undefined;
      return {
        name: 'lesson',
        lessonId: parts[1] ?? '',
        tab: tab && LESSON_TABS.includes(tab) ? tab : DEFAULT_LESSON_TAB,
      };
    }
    default:
      // 不认识的路径落回首页（= 当前这一课），不落到课程管理 —— 那是低频页。
      return { name: 'home' };
  }
}

export function href(route: Route): string {
  switch (route.name) {
    case 'home':
      return '#/';
    case 'lessons':
      return '#/lessons';
    case 'lesson':
      return `#/lesson/${route.lessonId}/${route.tab}`;
    case 'settings':
      return route.page ? `#/settings/${route.page}` : '#/settings';
    default:
      return `#/${route.name}`;
  }
}

/** 进一课的默认落点。绝大多数链接都该用它，而不是自己挑一个 tab。 */
export function lessonHref(lessonId: string, tab: LessonTab = DEFAULT_LESSON_TAB): string {
  return href({ name: 'lesson', lessonId, tab });
}

function subscribe(callback: () => void): () => void {
  window.addEventListener('hashchange', callback);
  return () => window.removeEventListener('hashchange', callback);
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(
    subscribe,
    () => window.location.hash,
    () => '',
  );
  // parse 每次返回新对象，但只在 hash 变化时重新渲染，不会造成循环。
  return parse(hash);
}

export function navigate(route: Route): void {
  window.location.hash = href(route);
}

/** 供 <a> 用：既保留「中键新开标签」的原生行为，又能在同页跳转。 */
export function useNavigate(): (route: Route) => void {
  return useCallback((route: Route) => navigate(route), []);
}

/** 进入新页面时滚回顶部 —— 长课程列表滚到一半点进去，不该停在半空。 */
export function useScrollToTopOnRouteChange(route: Route): void {
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [route.name, route.name === 'lesson' ? route.lessonId : '']);
}
