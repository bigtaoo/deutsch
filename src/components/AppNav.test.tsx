// SPEC §12.28 的导航契约：**三页 —— 通听 · 跟读 · 单词**（变更 98）。
//
// 这是形状类规定，不是功能规定 —— 所以从 FR 编号里推不出来，靠人眼也看不出「少了一项」
// （少的那一项只是不在了）。判据仍是一句话：这是不是一件我今天要做的事。
// 导入、来源、素材、记录都不是，所以它们进了设置；顶栏右边只有一个齿轮。
// 通听 / 跟读都指向**当前这一课**；课名在顶栏上，点开换课。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Route } from '@/app/router';
import { resetCurrentLessonForTests, setCurrentLessonId } from '@/app/currentLesson';
import { setFocus } from '@/app/focus';
import { useLessonStore } from '@/state/useLessonStore';
import type { Lesson } from '@/types/models';

// SyncChip 要读同步状态、发网络请求；导航的形状与它无关。
vi.mock('./SyncChip', () => ({ SyncChip: () => <span data-testid="sync-chip" /> }));

// 角标的数从 useDrillToday 来（它读 IndexedDB）；这里只测「贴在哪、怎么显示」，数直接给。
let remaining = 0;
vi.mock('@/drill/useDrillToday', () => ({
  useDrillToday: () => ({ remaining }),
}));

const { BottomTabs, TopBar, shouldShowBottomTabs } = await import('./AppNav');

function lesson(id: string, title: string, extra: Partial<Lesson> = {}): Lesson {
  return {
    id,
    title,
    source: { type: 'manual' },
    audioDuration: 30,
    sentences: [],
    createdAt: 0,
    updatedAt: 0,
    ...extra,
  };
}

const A = lesson('a', 'Auf dem Bock');
const B = lesson('b', 'Jojo 1', { collection: 'Jojo sucht das Glück · Staffel 1' } as Partial<Lesson>);

beforeEach(() => {
  remaining = 0;
  resetCurrentLessonForTests();
  setFocus(null);
  useLessonStore.setState({ lessons: [A, B], caches: {}, loaded: true });
});

afterEach(() => {
  // 先让 React 自己卸载：换课表是挂到 body 上的 portal，直接清 body 会让卸载找不到节点。
  cleanup();
  setFocus(null);
});

describe('shouldShowBottomTabs', () => {
  it('三个活动页、设置与设置里的那几页都画标签栏', () => {
    const routes: Route[] = [
      { name: 'lesson', lessonId: 'a', tab: 'listen' },
      { name: 'lesson', lessonId: 'a', tab: 'shadowing' },
      { name: 'vocab' },
      { name: 'settings' },
      { name: 'lessons' },
      { name: 'sources' },
      { name: 'cache' },
      { name: 'record' },
    ];
    for (const route of routes) expect(shouldShowBottomTabs(route)).toBe(true);
  });

  it('背词中、导入流程、一课的准备页不画', () => {
    expect(shouldShowBottomTabs({ name: 'drill' })).toBe(false);
    expect(shouldShowBottomTabs({ name: 'import' })).toBe(false);
    expect(shouldShowBottomTabs({ name: 'import-book' })).toBe(false);
    expect(shouldShowBottomTabs({ name: 'lesson', lessonId: 'a', tab: 'align' })).toBe(false);
  });

  it('跟读进行中（专注）哪一页都不画', () => {
    expect(shouldShowBottomTabs({ name: 'lesson', lessonId: 'a', tab: 'shadowing' }, true)).toBe(false);
  });
});

describe('底部标签栏', () => {
  it('正好三个活动：通听、跟读、单词', () => {
    render(<BottomTabs route={{ name: 'vocab' }} />);
    expect(screen.getAllByRole('link').map((a) => a.textContent)).toEqual(['通听', '跟读', '单词']);
  });

  it('课程、管道页、设置都不在标签栏里', () => {
    render(<BottomTabs route={{ name: 'vocab' }} />);
    for (const label of ['课程', '来源', '素材', '记录', '设置', '复习', '生词本']) {
      expect(screen.queryByRole('link', { name: label })).toBeNull();
    }
  });

  it('通听 / 跟读指向当前这一课；还没有当前课时落到首页', () => {
    render(<BottomTabs route={{ name: 'vocab' }} />);
    expect(screen.getByRole('link', { name: '通听' }).getAttribute('href')).toBe('#/');
    act(() => setCurrentLessonId('a'));
    expect(screen.getByRole('link', { name: '通听' }).getAttribute('href')).toBe('#/lesson/a/listen');
    expect(screen.getByRole('link', { name: '跟读' }).getAttribute('href')).toBe('#/lesson/a/shadowing');
  });

  it('亮哪一个跟着路由走；背词会话里仍亮「单词」', () => {
    const { unmount } = render(<BottomTabs route={{ name: 'lesson', lessonId: 'a', tab: 'shadowing' }} />);
    expect(screen.getByRole('link', { name: '跟读' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: '通听' })).not.toHaveAttribute('aria-current');
    unmount();
    render(<BottomTabs route={{ name: 'drill' }} />);
    expect(screen.getByRole('link', { name: /单词/ })).toHaveAttribute('aria-current', 'page');
  });

  it('今天还剩几个只贴在「单词」上，过百写 99+', () => {
    remaining = 120;
    render(<BottomTabs route={{ name: 'vocab' }} />);
    expect(screen.getByRole('link', { name: /单词/ }).textContent).toBe('单词99+');
    expect(screen.getByRole('link', { name: '通听' }).textContent).toBe('通听');
  });
});

describe('标签的样子（§12.29）', () => {
  it('两条导航上每个活动都带自己的图标，而且图标有那层半透明的底', () => {
    act(() => setCurrentLessonId('a'));
    const { unmount } = render(<BottomTabs route={{ name: 'vocab' }} />);
    const bottom = screen.getAllByRole('link').map((a) => a.querySelector('svg')?.innerHTML);
    for (const html of bottom) expect(html).toContain('icon-duo');
    expect(new Set(bottom).size).toBe(3);
    unmount();

    render(<TopBar route={{ name: 'vocab' }} />);
    const nav = screen.getAllByRole('navigation')[0]!;
    const top = within(nav).getAllByRole('link').map((a) => a.querySelector('svg')?.innerHTML);
    expect(top).toEqual(bottom);
  });

  it('桌面上选中的那项是浮起来的白片，不是一整块强调色', () => {
    render(<TopBar route={{ name: 'vocab' }} />);
    const nav = screen.getAllByRole('navigation')[0]!;
    const active = within(nav).getByRole('link', { name: /单词/ });
    expect(active).toHaveAttribute('aria-current', 'page');
    expect(active.className).toContain('bg-raised');
    expect(active.className).not.toMatch(/(^|\s)bg-accent(\s|$)/);
  });

  it('手机上的角标排在文字后面：读屏读到的是「单词 12」', () => {
    remaining = 12;
    render(<BottomTabs route={{ name: 'vocab' }} />);
    expect(screen.getByRole('link', { name: /单词/ }).textContent).toBe('单词12');
  });
});

/** 左上角那条返回（箭头是 aria-hidden 的图标，按可及名字找会跟齿轮的「设置」撞上）。 */
function backLink(): HTMLElement {
  const links = screen.queryAllByTestId('back');
  expect(links).toHaveLength(1);
  return links[0]!;
}

describe('顶部栏', () => {
  it('右边是一个齿轮，没有「更多」抽屉了', () => {
    render(<TopBar route={{ name: 'vocab' }} />);
    expect(screen.getByRole('link', { name: '设置' }).getAttribute('href')).toBe('#/settings');
    expect(screen.queryByLabelText('更多')).toBeNull();
  });

  it('在一课的通听 / 跟读上，标题就是课名，并带着这一课的「⋯」', () => {
    render(<TopBar route={{ name: 'lesson', lessonId: 'a', tab: 'listen' }} />);
    const h1 = screen.getByRole('heading', { level: 1 });
    expect(h1.textContent).toContain('Auf dem Bock');
    expect(screen.getByLabelText('这一课的更多操作')).toBeTruthy();
  });

  it('点课名弹出换课表：按来源分组，最后一行去课程管理', () => {
    render(<TopBar route={{ name: 'lesson', lessonId: 'a', tab: 'listen' }} />);
    fireEvent.click(within(screen.getByRole('heading', { level: 1 })).getByRole('button'));
    const sheet = screen.getByRole('dialog', { name: '换一课' });
    expect(within(sheet).getByRole('button', { name: 'Auf dem Bock' })).toHaveAttribute('aria-current', 'true');
    expect(within(sheet).getByText('Jojo sucht das Glück · Staffel 1')).toBeTruthy();
    expect(within(sheet).getByRole('link', { name: '管理课程…' }).getAttribute('href')).toBe('#/lessons');
  });

  it('换课保留当前标签：在跟读页换课，落到新课的跟读', () => {
    render(<TopBar route={{ name: 'lesson', lessonId: 'a', tab: 'shadowing' }} />);
    fireEvent.click(within(screen.getByRole('heading', { level: 1 })).getByRole('button'));
    const sheet = screen.getByRole('dialog', { name: '换一课' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Jojo 1' }));
    expect(location.hash).toBe('#/lesson/b/shadowing');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('设置里的那几页给一条回设置的返回；一课的准备页回通听；背词回单词', () => {
    const { unmount } = render(<TopBar route={{ name: 'sources' }} />);
    expect(backLink().textContent).toContain('设置');
    expect(backLink().getAttribute('href')).toBe('#/settings');
    unmount();

    const r2 = render(<TopBar route={{ name: 'lesson', lessonId: 'a', tab: 'align' }} />);
    expect(backLink().textContent).toContain('通听');
    expect(backLink().getAttribute('href')).toBe('#/lesson/a/listen');
    r2.unmount();

    render(<TopBar route={{ name: 'drill' }} />);
    expect(backLink().textContent).toContain('单词');
    expect(backLink().getAttribute('href')).toBe('#/vocab');
  });

  it('设置的二级页（§12.31）回设置第一层；第一层自己没有返回', () => {
    const r1 = render(<TopBar route={{ name: 'settings', page: 'account' }} />);
    expect(backLink().textContent).toContain('设置');
    expect(backLink().getAttribute('href')).toBe('#/settings');
    r1.unmount();

    render(<TopBar route={{ name: 'settings' }} />);
    expect(screen.queryByTestId('back')).toBeNull();
  });

  it('跟读进行中：顶栏只剩「× 停下」，换课、⋯、齿轮都收起', () => {
    const stop = vi.fn();
    render(<TopBar route={{ name: 'lesson', lessonId: 'a', tab: 'shadowing' }} />);
    act(() => setFocus({ stop }));
    fireEvent.click(screen.getByRole('button', { name: /停下/ }));
    expect(stop).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('link', { name: '设置' })).toBeNull();
    expect(screen.queryByLabelText('这一课的更多操作')).toBeNull();
    expect(within(screen.getByRole('heading', { level: 1 })).getByRole('button')).toBeDisabled();
  });
});
