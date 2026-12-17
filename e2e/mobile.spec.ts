// §12.1「手机为什么放底部」与 §12.2「底部单浮层契约」。
//
// 两条都是**只在窄屏成立**的规定，桌面项目里一条都验不到：底部标签栏是 `sm:hidden`，
// 而 --bottom-inset 那套变量存在的全部理由是「别让浮层压住内容」，
// 在一块 1280 宽的屏幕上压不压得住看不出来。
//
// 这个 project 跑在 Pixel 7 上（config 里 testMatch 只挑 *.mobile.spec.ts）。
// 它不能替代 iPhone 真机复验（安全区、WKWebView 的行为都不一样，§10 那一条还留着），
// 但「标签栏在不在、留白够不够」这两件事它答得了。

import { expect, test } from '@playwright/test';
import { importLesson, openApp } from './app';
import { MANUSCRIPT } from './fixtures';

const inset = (page: import('@playwright/test').Page) =>
  page.evaluate(() =>
    Number(
      getComputedStyle(document.documentElement).getPropertyValue('--bottom-inset').replace('px', ''),
    ),
  );

test('底部标签栏：三个活动，拇指可达', async ({ page }) => {
  await openApp(page);

  const tabs = page.locator('nav.fixed.inset-x-0.bottom-0');
  await expect(tabs).toBeVisible();
  await expect(tabs.locator('a')).toHaveText([/^通听/, /^跟读/, /^单词/]); // 单词后面可能跟着今天剩几个的角标

  // §12.1 把热区从约 30px 提到 44px 就是这条规定的由来。
  for (const link of await tabs.locator('a').all()) {
    const box = await link.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
});

test('点底部标签真的换页，并且当前那个是高亮的', async ({ page }) => {
  await openApp(page);
  await importLesson(page, { title: 'Der deutsche Wald', text: MANUSCRIPT });
  const tabs = page.locator('nav.fixed.inset-x-0.bottom-0');

  // 准备页（切句）上没有标签栏；回通听
  await expect(tabs).toHaveCount(0);
  await page.locator('header a:visible', { hasText: '通听' }).click();
  await expect(page).toHaveURL(/\/listen$/);
  await expect(tabs.locator('a[aria-current="page"]')).toHaveText(/^通听/);

  await tabs.getByRole('link', { name: /^跟读/ }).click();
  await expect(page).toHaveURL(/\/shadowing$/);
  await expect(tabs.locator('a[aria-current="page"]')).toHaveText(/^跟读/);

  await tabs.getByRole('link', { name: /^单词/ }).click();
  await expect(page).toHaveURL(/#\/vocab$/);
  await expect(tabs.locator('a[aria-current="page"]')).toHaveText(/^单词/);
});

test('一课的准备页与导入页收起标签栏，给一条回去的路', async ({ page }) => {
  await openApp(page);
  await importLesson(page, { title: 'Der deutsche Wald', text: MANUSCRIPT });

  await expect(page.locator('nav.fixed.inset-x-0.bottom-0')).toHaveCount(0);
  // 返回键：左箭头是图标（§12.30），字是去处。桌面顶栏里同 href 的另一份藏着，所以按可见性找。
  await expect(page.locator('header a[href$="/listen"]:visible')).toHaveText(/^\s*通听\s*$/);

  await page.goto('/#/import');
  await expect(page.locator('nav.fixed.inset-x-0.bottom-0')).toHaveCount(0);
  await expect(page.locator('header a[href="#/settings"]:visible').first()).toHaveText(/^\s*设置\s*$/);
});

test('--bottom-inset 按实测高度算出来，页面内容不会被标签栏压住', async ({ page }) => {
  await openApp(page);

  // 标签栏在场时留白 > 0，且和它的实测高度一致 —— 这正是那个写死的 pb-24 换掉的东西。
  const tabsHeight = (await page.locator('nav.fixed.inset-x-0.bottom-0').boundingBox())!.height;
  expect(await inset(page)).toBeCloseTo(tabsHeight, 0);

  // 切到没有标签栏的准备页（切句），留白跟着回到 0。
  await importLesson(page, { title: 'Der deutsche Wald', text: MANUSCRIPT });
  await expect(page.locator('nav.fixed.inset-x-0.bottom-0')).toHaveCount(0);
  expect(await inset(page)).toBe(0);
});

test('页面不横向滚动 —— 窄屏上出现横向滚动条就是有东西溢出了', async ({ page }) => {
  for (const hash of ['#/', '#/lessons', '#/vocab', '#/drill', '#/record', '#/settings', '#/settings/account', '#/settings/align', '#/import']) {
    await page.goto(`/${hash}`);
    await expect(page.locator('main')).not.toBeEmpty();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, hash).toBeLessThanOrEqual(1);
  }
});

test('顶部在手机上只说「你在哪儿」，不再横排活动', async ({ page }) => {
  await openApp(page);
  // 桌面那排活动链接在窄屏是 hidden。
  await expect(page.locator('header nav')).toBeHidden();
  await page.goto('/#/vocab');
  await expect(page.locator('header span.text-title.font-semibold')).toHaveText('单词');
});

test('通听页：音频条叠在标签栏上面，留白等于两者之和', async ({ page }) => {
  await openApp(page);
  await importLesson(page, { title: 'Der deutsche Wald', text: MANUSCRIPT });
  await page.locator('header a:visible', { hasText: '通听' }).click();

  const tabs = page.locator('nav.fixed.inset-x-0.bottom-0');
  await expect(tabs).toBeVisible();
  const tabsBox = (await tabs.boundingBox())!;
  const bar = page.getByRole('region', { name: '播放条' });
  await expect(bar).toBeVisible();
  const barBox = (await bar.boundingBox())!;
  // 音频条的下沿贴着标签栏的上沿
  expect(Math.abs(barBox.y + barBox.height - tabsBox.y)).toBeLessThanOrEqual(1);
  // 条是固定定位的，里面溢出不会撑出横向滚动条（上面那条「不横向溢出」量不到它），
  // 只会把最右边的变速切掉 —— 所以逐个量按钮的右边沿。
  const width = page.viewportSize()!.width;
  const rights = await bar.getByRole('button').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().right));
  expect(rights.length).toBeGreaterThan(4);
  for (const right of rights) expect(right).toBeLessThanOrEqual(width);
  // §12.30：窄屏的变速收成一颗轮换键，和播放键坐同一行 —— 四档分段摊开时会被挤到第三行。
  const play = (await bar.getByRole('button', { name: '播放', exact: true }).boundingBox())!;
  const rate = (await bar.getByRole('button', { name: /^变速：/ }).boundingBox())!;
  expect(Math.abs(play.y + play.height / 2 - (rate.y + rate.height / 2))).toBeLessThanOrEqual(2);
  // 两层各自按实测高度取整，所以允许 1px 的取整差。
  await expect
    .poll(async () => Math.abs((await inset(page)) - (tabsBox.height + barBox.height)))
    .toBeLessThanOrEqual(1);
});
