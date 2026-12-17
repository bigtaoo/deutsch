// 设置拆成二级页（§12.31，变更 101）。
//
// 守三件事：第一层**只有入口**（导出、登录、主题这些控件都不在这一层）；
// 每个入口带一行「现在是什么状态」的小字；从二级页回来走顶栏左边那条「‹ 设置」，
// 而且回来之后那行小字已经是新的状态。

import { expect, test } from '@playwright/test';
import { openApp, openSettingsPage } from './app';

test('第一层只有入口，每行带一行状态小字', async ({ page }) => {
  await openApp(page);
  await openSettingsPage(page, '设置');
  const main = page.getByRole('main');

  for (const group of ['课程', '学习', '账号', '系统']) {
    await expect(main.getByRole('region', { name: group })).toBeVisible();
  }
  // 低频操作的控件一个都不在第一层
  await expect(main.getByRole('button', { name: '导出备份 JSON' })).toHaveCount(0);
  await expect(main.getByRole('group', { name: '主题' })).toHaveCount(0);

  // 状态小字：主题默认跟随系统；同步要么没配（CI 构建没有 .env.local），要么没登录
  await expect(main.getByRole('link', { name: /^外观/ })).toContainText('跟随系统');
  await expect(main.getByRole('link', { name: /^账号与备份/ })).toContainText(/同步未配置|未登录/);
  await expect(main.getByRole('link', { name: /^学习参数/ })).toContainText('跟读每句 1 遍');
});

test('进二级页改一档主题，顶栏「‹ 设置」回来，入口上的小字已经变了', async ({ page }) => {
  await openApp(page);
  await openSettingsPage(page, '外观');
  await expect(page).toHaveURL(/#\/settings\/appearance$/);

  await page.getByRole('button', { name: '夜间', exact: true }).click();

  const back = page.getByTestId('back');
  await expect(back).toHaveText(/^\s*设置\s*$/);
  await back.click();
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(page.getByRole('main').getByRole('link', { name: /^外观/ })).toContainText('夜间');
});

test('账号与备份是一页三块：账号、手动导出导入、从服务器恢复', async ({ page }) => {
  await openApp(page);
  await openSettingsPage(page, '账号与备份');
  await expect(page).toHaveURL(/#\/settings\/account$/);
  for (const title of ['账号', '手动导出与导入', '从服务器恢复']) {
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
  }
});

test('认不出的二级页落回设置第一层，不白屏也不回首页', async ({ page }) => {
  await openApp(page);
  await page.goto('/#/settings/keine-ahnung');
  await expect(page.getByRole('main').getByRole('region', { name: '系统' })).toBeVisible();
});
