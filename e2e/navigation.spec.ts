// SPEC §12.28 的导航契约（三页：通听 · 跟读 · 单词），以及 hash 路由在真浏览器里的行为。
//
// 单测已经从 useRoute 那一侧验过解析（src/app/router.test.ts）。这里补的是
// jsdom 里问不出来的那半边：**地址栏里粘一个链接进去，页面真的是那一页吗**，
// 以及浏览器的前进/后退按钮 —— 后者在 Android 壳里就是硬件返回键（§7.10）。

import { expect, test } from '@playwright/test';
import { importLesson, openApp, openSettingsPage } from './app';
import { MANUSCRIPT } from './fixtures';

test('全新安装：空态说清楚下一步做什么，而不是一片空白', async ({ page }) => {
  await openApp(page);
  await expect(page.getByText('还没有课程')).toBeVisible();
  await expect(page.getByRole('main').getByRole('link', { name: '手动导入' })).toBeVisible();
  await expect(page.getByRole('main').getByRole('link', { name: '从 DW 导入' })).toBeVisible();
});

test('空库上不提醒备份 —— 那时还没有任何东西可丢', async ({ page }) => {
  await openApp(page);
  await expect(page.getByText(/手动导出/)).toHaveCount(0);
});

test('三个活动直接可达；顶栏右边是齿轮，没有「更多」抽屉', async ({ page }) => {
  await openApp(page);
  const nav = page.locator('header nav');
  await expect(nav.getByRole('link')).toHaveText([/^通听/, /^跟读/, /^单词/]);
  await expect(page.locator('header a[href="#/review"]')).toHaveCount(0);
  await expect(page.getByLabel('更多')).toHaveCount(0);
  await expect(page.locator('header').getByRole('link', { name: '设置', exact: true })).toBeVisible();
});

test('设置里的「课程」「学习」两块，每一页都真的打得开，并带一条回设置的路', async ({ page }) => {
  for (const [label, hash] of [
    ['课程管理', '#/lessons'],
    ['从 DW 导入', '#/sources'],
    ['导入教材', '#/import-book'],
    ['手动导入', '#/import'],
    ['素材', '#/cache'],
    ['学习记录', '#/record'],
  ] as const) {
    await openApp(page);
    await openSettingsPage(page, label);
    await expect(page).toHaveURL(new RegExp(`${hash}$`));
    // 打开了但报错、白屏都算没打开 —— 所以要求页面上真的有内容。
    await expect(page.locator('main')).not.toBeEmpty();
    await expect(page.locator('header a[href="#/settings"]').first()).toBeVisible();
  }
});

test('打开应用直接落在上次那一课的通听；课名点开能换课', async ({ page }) => {
  await openApp(page);
  await importLesson(page, { title: 'Der deutsche Wald', text: MANUSCRIPT });
  const listen = page.url().replace(/\/sentences$/, '/listen');
  await importLesson(page, { title: 'Zweite Lektion', text: MANUSCRIPT });
  await page.goto(listen);
  await expect(page.getByRole('heading', { level: 1, name: /Der deutsche Wald/ })).toBeVisible();

  // 刷新 / 重开：空 hash 落回刚才那一课
  await page.goto('/');
  await expect(page).toHaveURL(listen);

  // 在跟读上换课：落到另一课的跟读
  await page.locator('header nav').getByRole('link', { name: /^跟读/ }).click();
  await expect(page).toHaveURL(/\/shadowing$/);
  await page.getByRole('heading', { level: 1 }).getByRole('button').click();
  const sheet = page.getByRole('dialog', { name: '换一课' });
  await sheet.getByRole('button', { name: 'Zweite Lektion' }).click();
  await expect(page).toHaveURL(/\/shadowing$/);
  await expect(page.getByRole('heading', { level: 1, name: /Zweite Lektion/ })).toBeVisible();

  // 表的最后一行去课程管理
  await page.getByRole('heading', { level: 1 }).getByRole('button').click();
  await page.getByRole('dialog', { name: '换一课' }).getByRole('link', { name: '管理课程…' }).click();
  await expect(page).toHaveURL(/#\/lessons$/);
});

test('深链接：地址栏直接粘进去就是那一页', async ({ page }) => {
  for (const hash of ['#/vocab', '#/drill', '#/record', '#/settings', '#/settings/version', '#/cache', '#/sources', '#/lessons']) {
    await page.goto(`/${hash}`);
    await expect(page).toHaveURL(new RegExp(`${hash}$`));
    await expect(page.locator('main')).not.toBeEmpty();
  }
});

test('旧的复习地址（收藏夹里可能还有）落到单词页', async ({ page }) => {
  await page.goto('/#/review');
  await expect(page.getByRole('heading', { name: '单词', level: 1 })).toBeVisible();
});

test('认不出的地址退回首页，而不是白屏', async ({ page }) => {
  await page.goto('/#/keine-ahnung');
  await expect(page.getByText('还没有课程')).toBeVisible();
});

test('前进后退按钮走的是同一条 hash 历史（Android 的硬件返回键靠它）', async ({ page }) => {
  await openApp(page);
  await page.goto('/#/vocab');
  await page.goto('/#/record');

  await page.goBack();
  await expect(page).toHaveURL(/#\/vocab$/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/$|\/$/);
  await page.goForward();
  await expect(page).toHaveURL(/#\/vocab$/);
});

test('桌面宽度下不画底部标签栏（§12.2：底部一次只有一层）', async ({ page }) => {
  await openApp(page);
  // sm:hidden —— 桌面上它在 DOM 里但不可见。
  await expect(page.locator('nav.fixed.inset-x-0.bottom-0')).toBeHidden();
});

test('控制台里没有报错 —— 白屏之前先是一条红字', async ({ page }) => {
  const errors: string[] = [];
  // 预览服务器的 origin 不在同步服务器的 CORS 白名单里：词库请求在这里必然被挡，那不是应用的错。
  // 给一份空词库（200）：503 也会在控制台留一条红字。
  await page.route('**/v1/wordbank**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"version":"e2e","items":[]}' }),
  );
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  await openApp(page);
  await page.goto('/#/vocab');
  await page.goto('/#/drill');
  await page.goto('/#/record');
  await page.goto('/#/settings');
  // 设置的每一个二级页都打开一次（§12.31）：拆页之后它们各自是一个挂载点，
  // 以前全铺在一页上时「打开设置」顺手就把它们都渲染过了，现在不会。
  for (const sub of ['study', 'account', 'appearance', 'dict', 'align', 'storage', 'version']) {
    await page.goto(`/#/settings/${sub}`);
    await expect(page.locator('main')).not.toBeEmpty();
  }
  await page.goto('/#/lessons');

  expect(errors).toEqual([]);
});
