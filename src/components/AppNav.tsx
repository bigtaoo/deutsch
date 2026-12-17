// 应用导航（SPEC §12.1 / §12.28）。
//
// ── 三页：通听 · 跟读 · 单词（变更 98）──
// 每天真正做的事只有三件：听一课、跟读一课、背今天的词。导航就只放这三件，
// 「课程」不再是一页 —— 通听与跟读都指向**当前这一课**（最后一次打开的那一课，
// 见 app/currentLesson.ts），换课是顶栏课名上的一个下拉（LessonPicker）。
// 导入、来源、素材、记录这些「不是今天要做的事」全部收进设置（§12.28 第 5 条），
// 顶栏右边从「⋯ 抽屉」换成一个齿轮。
//
// 判据仍是变更 36 那一句：**这是不是一件我今天要做的事**。
//
// ── 手机为什么放底部 ──
// 拇指可达。标签栏与音频条叠放（音频条在上，见 bottomLayer.ts）——
// 通听页底部同时有两样东西，这是三页结构的代价，换来的是任何时候一下就能去跟读。
// 标签栏在三种时候收起：跟读进行中（专注，见 app/focus.ts）、背词中（#/drill）、
// 以及推进去的流程页 / 准备页（导入、切句、译文…）。

import { useState } from 'react';
import { href, type LessonTab, type Route } from '@/app/router';
import { useCurrentLessonId } from '@/app/currentLesson';
import { useFocus } from '@/app/focus';
import { useDrillToday } from '@/drill/useDrillToday';
import { useLessonStore } from '@/state/useLessonStore';
import { useBottomLayer } from './bottomLayer';
import { SyncChip } from './SyncChip';
import { LessonMenu } from './LessonMenu';
import { LessonPicker } from './LessonPicker';

type ActivityKey = 'listen' | 'shadowing' | 'vocab';

interface Activity {
  key: ActivityKey;
  /** 底部标签栏与顶部导航共用的名字。 */
  label: string;
  icon: (props: { className: string }) => React.ReactElement;
}

/** 三个活动：听、跟读、背。 */
const ACTIVITIES: Activity[] = [
  { key: 'listen', label: '通听', icon: HeadphonesIcon },
  { key: 'shadowing', label: '跟读', icon: MicIcon },
  { key: 'vocab', label: '单词', icon: CardsIcon },
];

/** 通听 / 跟读指向当前这一课；一课都没有（或还没打开过）时落到首页，首页自己会挑一课或给空状态。 */
function activityRoute(key: ActivityKey, lessonId: string | null): Route {
  if (key === 'vocab') return { name: 'vocab' };
  return lessonId ? { name: 'lesson', lessonId, tab: key } : { name: 'home' };
}

/**
 * 当前这一课，但只认还在的课：那一课被删了（或还没从备份里恢复）时当作没有，
 * 标签指向首页，由首页去挑一课 —— 而不是把人带到「找不到这一课」。
 */
function useLiveCurrentLessonId(): string | null {
  const id = useCurrentLessonId();
  const exists = useLessonStore((s) => (id ? s.lessons.some((l) => l.id === id) : false));
  return exists ? id : null;
}

/** 单词会话（#/drill）是从单词页推进去的，导航上仍亮「单词」。 */
function isActive(key: ActivityKey, route: Route): boolean {
  if (key === 'vocab') return route.name === 'vocab' || route.name === 'drill';
  return route.name === 'lesson' && route.tab === key;
}

const SETTINGS_PAGES: Partial<Record<Route['name'], string>> = {
  lessons: '课程管理',
  sources: '来源',
  import: '手动导入',
  'import-book': '导入教材',
  cache: '素材',
  record: '记录',
};

/**
 * 不在三个活动上的页面，顶栏左边给一条返回：设置里的那几页回设置，
 * 一课的准备页（切句 / 译文 / 笔记 / 对齐）回这一课的通听，背词会话回单词。
 */
function backOf(route: Route): { route: Route; label: string } | null {
  if (route.name in SETTINGS_PAGES) return { route: { name: 'settings' }, label: '设置' };
  if (route.name === 'drill') return { route: { name: 'vocab' }, label: '单词' };
  if (route.name === 'lesson' && route.tab !== 'listen' && route.tab !== 'shadowing') {
    return { route: { name: 'lesson', lessonId: route.lessonId, tab: 'listen' }, label: '通听' };
  }
  return null;
}

function pageTitle(route: Route): string {
  if (route.name === 'vocab' || route.name === 'drill') return '单词';
  if (route.name === 'settings') return '设置';
  return SETTINGS_PAGES[route.name] ?? '努力学德语';
}

/**
 * 今天还剩几个词（FR-22.17）。**每天唯一的待办**，所以它在两处导航上都是一个角标，
 * 而不是首页上一条会被读一次就再也不读的横幅。数字跟单词页的「今天 x / 200」同源。
 */
export function useDueCount(): number {
  return useDrillToday().remaining;
}

export function TopBar({ route }: { route: Route }) {
  const dueCount = useDueCount();
  const currentId = useLiveCurrentLessonId();
  const focus = useFocus();
  const lessonId = route.name === 'lesson' ? route.lessonId : null;
  const lesson = useLessonStore((s) => (lessonId ? s.lessons.find((l) => l.id === lessonId) : undefined));
  const [picking, setPicking] = useState(false);
  const back = backOf(route);
  const tab: LessonTab = route.name === 'lesson' ? route.tab : 'listen';

  return (
    <header className="app-nav sticky top-0 z-30 border-b border-line bg-raised/95 backdrop-blur">
      <div className="mx-auto flex max-w-4xl items-center gap-2 px-4 pb-2">
        {/* 桌面：三个活动直接排在顶部。手机：交给底部标签栏。专注时桌面上也收起。 */}
        {!focus && (
          <nav className="hidden items-center gap-1 sm:flex">
            {ACTIVITIES.map((item) => {
              const active = isActive(item.key, route);
              return (
                <a
                  key={item.key}
                  href={href(activityRoute(item.key, currentId))}
                  aria-current={active ? 'page' : undefined}
                  className={`flex min-h-11 items-center rounded-ctl px-3 text-ui ${
                    active ? 'bg-accent text-accent-ink' : 'text-muted hover:bg-sunken hover:text-ink'
                  }`}
                >
                  {item.label}
                  {item.key === 'vocab' && dueCount > 0 && (
                    <span
                      className={`tnum ml-1.5 rounded-full px-1.5 text-note ${
                        active ? 'bg-accent-ink/20' : 'bg-accent text-accent-ink'
                      }`}
                    >
                      {dueCount > 99 ? '99+' : dueCount}
                    </span>
                  )}
                </a>
              );
            })}
          </nav>
        )}

        <div className="flex min-w-0 flex-1 items-center">
          {lesson && !back ? (
            // 课名就是换课的开关（§12.28 第 3 条）。h1 留着：它仍是这一页的标题。
            <h1 className="min-w-0 text-ui font-semibold sm:ml-2">
              <button
                type="button"
                onClick={() => setPicking(true)}
                disabled={!!focus}
                className="-ml-2 flex min-h-11 max-w-full items-center gap-1 rounded-ctl px-2 text-left hover:bg-sunken disabled:hover:bg-transparent"
              >
                <span className="min-w-0 truncate">{lesson.title}</span>
                {!focus && (
                  <span aria-hidden className="shrink-0 text-note text-faint">
                    ▾
                  </span>
                )}
              </button>
            </h1>
          ) : back ? (
            <>
              <a
                href={href(back.route)}
                className="-ml-2 flex min-h-11 shrink-0 items-center gap-1 rounded-ctl px-2 text-ui text-muted hover:bg-sunken"
              >
                <span aria-hidden>‹</span> {back.label}
              </a>
              {/* 一课的准备页（切句、译文…）：回去的路旁边仍说清楚是哪一课。 */}
              {lesson && <h1 className="ml-1 min-w-0 truncate text-ui font-semibold">{lesson.title}</h1>}
            </>
          ) : (
            <span className="text-title font-semibold sm:hidden">{pageTitle(route)}</span>
          )}
        </div>

        <div className="ml-auto flex items-center gap-1">
          <SyncChip />
          {focus ? (
            <button
              type="button"
              onClick={focus.stop}
              className="flex min-h-11 items-center gap-1 rounded-ctl border border-line-strong px-3 text-ui text-ink hover:bg-sunken"
            >
              <span aria-hidden>×</span> 停下
            </button>
          ) : (
            <>
              {lesson && <LessonMenu lesson={lesson} tab={tab} />}
              <a
                href={href({ name: 'settings' })}
                aria-label="设置"
                aria-current={route.name === 'settings' ? 'page' : undefined}
                className={`flex size-11 items-center justify-center rounded-ctl hover:bg-sunken hover:text-ink ${
                  route.name === 'settings' ? 'text-accent' : 'text-muted'
                }`}
              >
                <GearIcon className="size-6" />
              </a>
            </>
          )}
        </div>
      </div>

      {picking && <LessonPicker currentId={lessonId} tab={tab} onClose={() => setPicking(false)} />}
    </header>
  );
}

export function BottomTabs({ route }: { route: Route }) {
  // 回调 ref 而不是 useRef：useRef 在首帧是 null，而读 `.current` 不会触发重渲染，
  // 高度就永远是 0。useState 让「元素挂上了」成为一次真实的状态变化。
  const [el, setEl] = useState<HTMLElement | null>(null);
  useBottomLayer('tabbar', el);

  const dueCount = useDueCount();
  const currentId = useLiveCurrentLessonId();

  return (
    <nav
      ref={setEl}
      className="app-bottom-safe fixed inset-x-0 bottom-0 z-30 border-t border-line bg-raised/95 backdrop-blur sm:hidden"
    >
      <div className="mx-auto flex max-w-4xl">
        {ACTIVITIES.map((item) => {
          const active = isActive(item.key, route);
          const Icon = item.icon;
          return (
            <a
              key={item.key}
              href={href(activityRoute(item.key, currentId))}
              aria-current={active ? 'page' : undefined}
              className={`relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 ${
                active ? 'text-accent' : 'text-muted'
              }`}
            >
              <Icon className="size-6" />
              <span className="text-note leading-none">{item.label}</span>
              {/* 今天还剩几个只贴在「单词」上。它是这个应用每天唯一的待办。 */}
              {item.key === 'vocab' && dueCount > 0 && (
                <span className="absolute top-1.5 right-[calc(50%-1.5rem)] min-w-4 rounded-full bg-accent px-1 text-center text-[0.625rem] leading-4 text-accent-ink">
                  {dueCount > 99 ? '99+' : dueCount}
                </span>
              )}
            </a>
          );
        })}
      </div>
    </nav>
  );
}

/**
 * 标签栏什么时候收起（见文件头）。`focusing` 由 App 从 useFocus() 传进来 ——
 * 这个函数本身保持纯函数，测试里不用去摆一个跟读状态机。
 */
export function shouldShowBottomTabs(route: Route, focusing = false): boolean {
  if (focusing) return false;
  if (route.name === 'drill' || route.name === 'import' || route.name === 'import-book') return false;
  if (route.name === 'lesson') return route.tab === 'listen' || route.tab === 'shadowing';
  return true;
}

/* ── 图标 ──
   纯手写路径，不引图标库：一共四个，而 stroke 宽度和圆角要跟这套令牌对齐。
   全部 24×24、`currentColor`、只用 stroke —— 于是深色模式下不需要第二份。 */

function HeadphonesIcon({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className={className} aria-hidden>
      <path d="M4 14v-2a8 8 0 0 1 16 0v2" strokeLinecap="round" />
      <rect x="2.5" y="13.5" width="4" height="7" rx="2" />
      <rect x="17.5" y="13.5" width="4" height="7" rx="2" />
    </svg>
  );
}

function CardsIcon({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className={className} aria-hidden>
      <rect x="6.5" y="7.5" width="15" height="12" rx="2.5" />
      <path d="M17 4.5H5A2.5 2.5 0 0 0 2.5 7v9" strokeLinecap="round" />
    </svg>
  );
}

function MicIcon({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className={className} aria-hidden>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" strokeLinecap="round" />
    </svg>
  );
}

function GearIcon({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className={className} aria-hidden>
      <circle cx="12" cy="12" r="3" />
      <path
        d="M12 2.75v2.5M12 18.75v2.5M21.25 12h-2.5M5.25 12h-2.5M18.54 5.46l-1.77 1.77M7.23 16.77l-1.77 1.77M18.54 18.54l-1.77-1.77M7.23 7.23 5.46 5.46"
        strokeLinecap="round"
      />
      <circle cx="12" cy="12" r="6.25" />
    </svg>
  );
}
