// FR-1.6 ~ FR-1.9 / FR-3.6a：教材导入（2026-09-26）。
//
// jsdom 给不了的三件事在这里验：
//   · `<input type=file multiple>` 真的一次选进好几轨；
//   · 几轨 WAV 真的被浏览器解码、拼成一个音频，时长是加起来的（WAV 兜底那条路，要 Web Audio）；
//   · 换设备之后一次选齐整组音频，同步来的时间戳**不被重对**（那个 bug 本身）。

import { expect, test } from '@playwright/test';
import { importBackup, openApp } from './app';
import { wavBytes } from './fixtures';
import type { BackupFile } from '../src/backup/types';
import type { Sentence } from '../src/types/models';

/** 照 Aspekte neu C1 Transkript 的版式（不是内容）：硬换行、行尾连字符、页码、页边音轨号、说话人符号。 */
const TRANSCRIPT = [
  'Transkript zum Lehrbuch',
  'Kapitel 1 Alltägliches',
  'Modul 2 Aufgabe 2a',
  ' ●  Hallo, seid wieder einmal herzlich ',
  'willkommen bei uns.',
  ' ○  Ja, genau. Das Gemeinschafts-',
  'leben ist schön.',
  '1.2',
  '1.3',
  '2',
  'Modul 4 Aufgabe 2c',
  ' ●  Gibt es goldene Regeln?',
  ' ○  Ja, kann man sagen.',
  'Kapitel 2 Hast du Worte?',
  'Auftakt Aufgabe 2a',
  ' ●  Kennt ihr den?',
].join('\n');

const wav = (name: string) => ({ name, mimeType: 'audio/wav', buffer: wavBytes(2) });

test('整份文稿按题导入：勾一章、一题两轨、拼成一个音频、说话人从正文里拿掉', async ({ page }) => {
  await openApp(page);
  await page.goto('/#/import-book');

  await page.getByPlaceholder('Aspekte neu C1').fill('Aspekte neu C1');
  const box = page.getByPlaceholder('把整份 Transkript 粘贴到这里…');
  await box.fill(TRANSCRIPT);
  await box.blur();
  await expect(page.getByText('2 章 · 3 题')).toBeVisible();

  // 说话人符号默认勾上
  await expect(page.getByRole('checkbox', { name: /●/ })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /○/ })).toBeChecked();

  await page.getByRole('checkbox', { name: 'Kapitel 1 Alltägliches' }).check();
  await page.getByRole('button', { name: '多一轨' }).first().click();
  await expect(page.getByText('2 轨')).toBeVisible();

  await page
    .locator('input[type="file"][accept="audio/*"]:not([webkitdirectory])')
    .setInputFiles([wav('1_04.wav'), wav('1_02.wav'), wav('1_03.wav')]); // 选的顺序乱，按文件名排
  await expect(page.getByText('1_02.wav、1_03.wav')).toBeVisible();
  await expect(page.getByText('1_04.wav', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: '导入 2 课' }).click();
  await expect(page).toHaveURL(/#\/lessons$/);

  // 默认折叠的一组
  const group = page.locator('details', { hasText: 'Aspekte neu C1' });
  await expect(group.locator('summary').getByText(/^2 课 · /)).toBeVisible();
  await group.locator('summary').click();
  const first = group.getByRole('link', { name: /Kapitel 1 · Modul 2 Aufgabe 2a/ });
  await expect(first).toBeVisible();
  await expect(first).toContainText('0:04'); // 两轨各 2 秒，拼起来 4 秒

  await first.click();
  const lessonId = new URL(page.url()).hash.match(/#\/lesson\/([^/]+)\//)![1];
  await page.goto(`/#/lesson/${lessonId}/sentences`);
  await expect(page.getByText('Hallo, seid wieder einmal herzlich willkommen bei uns.')).toBeVisible();
  await expect(page.getByText('Das Gemeinschaftsleben ist schön.')).toBeVisible();
  await expect(page.getByLabel('说话人 ○')).toBeVisible();
  await expect(page.getByText(/^● /)).toHaveCount(0);
});

/** 另一台设备上的样子：标注层（含时间戳和文件清单）同步来了，音频没有。 */
function syncedBookBackup(now = Date.now() + 60_000): BackupFile {
  const texts = ['Gibt es goldene Regeln?', 'Ja, kann man sagen.'];
  let charStart = 0;
  const sentences: Sentence[] = texts.map((text, index) => {
    const s: Sentence = {
      index,
      text,
      charStart,
      charEnd: charStart + text.length,
      startTime: index * 2,
      endTime: index * 2 + 1.8,
      endTimeExplicit: true,
      timingSource: 'auto',
      blanks: [],
      markedDifficult: false,
      excluded: false,
      speaker: index === 0 ? '●' : '○',
    };
    charStart += text.length + 3;
    return s;
  });
  return {
    _warning: 'Contains copyrighted text. Local backup only. Do not share.',
    formatVersion: 1,
    exportedAt: now,
    lessons: [
      {
        id: 'book-lesson-1',
        title: 'Kapitel 1 · Modul 4 Aufgabe 2c',
        collection: 'Aspekte neu C1',
        speakers: ['●', '○'],
        source: { type: 'manual', audioFileName: '1_10.wav', audioFiles: ['1_10.wav', '1_11.wav'] },
        audioDuration: 4, // 两轨各 2 秒；字节数故意不记 —— 走「比时长」那一档
        sentences,
        createdAt: now - 86_400_000,
        updatedAt: now,
      },
    ],
    vocab: [],
  } as unknown as BackupFile;
}

test('换设备后一次选齐整组音频：按文件名各归各课，同步来的时间戳不重对（FR-3.6a）', async ({ page }) => {
  await openApp(page);
  await importBackup(page, syncedBookBackup());
  await page.goto('/#/lessons');

  const group = page.locator('details', { hasText: 'Aspekte neu C1' });
  await expect(group.getByText('1 课缺音频')).toBeVisible();
  await group.locator('summary').click();

  // 多选进来一个不相干的文件，顺序也是乱的
  await group
    .locator('input[type="file"][accept="audio/*"]:not([webkitdirectory])')
    .setInputFiles([wav('1_11.wav'), wav('fremd.wav'), wav('1_10.wav')]);

  await expect(group.getByText('补上了 1 课，时间戳都是同步来的，不用重对。')).toBeVisible();
  await expect(group.getByText('1 课缺音频')).toHaveCount(0);
});

test('单个文件的课在课程页上绑回同一份音频：提示时间戳是同步来的，不重对（FR-3.6a 的另一个入口）', async ({ page }) => {
  const backup = syncedBookBackup();
  const [synced] = backup.lessons;
  backup.lessons = [
    { ...synced, id: 'single-1', source: { type: 'manual', audioFileName: 'solo.wav' }, audioDuration: 2 },
  ];
  await openApp(page);
  await importBackup(page, backup);
  await page.goto('/#/lesson/single-1/listen');

  await page.locator('input[type="file"][accept="audio/*"]:not([webkitdirectory])').setInputFiles([wav('solo.wav')]);
  // 绑上之后「素材未下载」那块横幅整个消失（提示文字在它里面，跟着一起没了），播放器拿到了 2 秒的音频
  // §12.30：时间码分坐进度条两端，右边那个是总长
  await expect(page.getByRole('region', { name: '播放条' }).getByText('0:02', { exact: true })).toBeVisible();
  // 判据是**底部没有冒出对齐进度条**：排进队的话它在 enqueue 的同一帧就出现（反向验证过：
  // 把 shouldRealign 改回恒为 true，这一条会红）。等一会儿再看，是因为这是一个「不该发生」的断言
  await page.waitForTimeout(1500);
  await expect(page.getByLabel(/^对齐中/)).toHaveCount(0);
  // 覆盖率搬进了「⋯ → 对齐」那一页（§12.26，变更 93）——
  // 头部在一切正常时一个字都不画，所以这一条得进去看。
  await page.goto('/#/lesson/single-1/align');
  // 这句话有两处：「⋯」菜单里那一行副标题，和这一页本体。取后一个。
  await expect(page.getByText('已对齐 2 / 2 句').last()).toBeVisible();
  // 而头部确实一个状态字都没有了（§12.26）——「重新对齐」只在这一页上
  await expect(page.getByRole('button', { name: '重新对齐' })).toBeVisible();
  await page.goto('/#/lesson/single-1/listen');
  await expect(page.getByRole('button', { name: '重新对齐' })).toHaveCount(0);
});

test('拼过的课在课程页上少选一轨：不绑，把缺的文件名报出来', async ({ page }) => {
  await openApp(page);
  await importBackup(page, syncedBookBackup());
  await page.goto('/#/lesson/book-lesson-1/listen');

  await expect(page.getByText(/要把这几个文件一起选上：1_10\.wav、1_11\.wav/)).toBeVisible();
  await page.locator('input[type="file"][accept="audio/*"]:not([webkitdirectory])').setInputFiles([wav('1_10.wav')]);
  await expect(page.getByText(/还缺这几个文件：1_11\.wav/)).toBeVisible();
});

/**
 * 手搓一份两栏、页边带轨号的 PDF（版式照 Aspekte neu C1 Transkript 的坐标，内容是编的）。
 * 只用 Helvetica + ASCII，免得还要嵌字体。每行 `[字号, x, y, 文字]`。
 */
function transcriptPdf(): Buffer {
  const lines: Array<[number, number, number, string]> = [
    [15, 57, 780, 'Kapitel 1 Alltaegliches'],
    [12, 57, 750, 'Modul 2 Aufgabe 2a'],
    [7, 35, 737, '1.2'],
    [10, 57, 730, 'Hallo und herzlich willkommen bei uns.'],
    [7, 35, 713, '1.3'],
    [10, 57, 706, 'Das ist schon der zweite Teil.'],
    [12, 305, 780, 'Modul 4 Aufgabe 2c'],
    [7, 549, 767, '1.4'],
    [10, 305, 760, 'Gibt es goldene Regeln? Ja, die gibt es.'],
  ];
  const content = lines.map(([size, x, y, text]) => `BT /F1 ${size} Tf 1 0 0 1 ${x} ${y} Tm (${text}) Tj ET`).join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

test('直接选 PDF：构建产物里 pdf.js 的 worker 真能加载，页边轨号配上文件名里的轨号（FR-1.10）', async ({ page }) => {
  await openApp(page);
  await page.goto('/#/import-book');
  await page.getByPlaceholder('Aspekte neu C1').fill('Aspekte neu C1');

  await page
    .locator('input[type="file"][accept^="application/pdf"]')
    .setInputFiles({ name: 'Transkript.pdf', mimeType: 'application/pdf', buffer: transcriptPdf() });
  await expect(page.getByText('1 章 · 2 题')).toBeVisible();

  await page.getByRole('checkbox', { name: 'Kapitel 1 Alltaegliches' }).check();
  await expect(page.getByRole('button', { name: '音轨 1.2' })).toBeVisible();
  await expect(page.getByRole('button', { name: '音轨 1.4' })).toBeVisible();

  // 乱序、夹一个练习册的轨
  await page
    .locator('input[type="file"][accept="audio/*"]:not([webkitdirectory])')
    .setInputFiles([wav('LB_CD1 (4).wav'), wav('AB_12.wav'), wav('LB_CD1 (3).wav'), wav('LB_CD1 (2).wav')]);
  await expect(page.getByText('LB_CD1 (2).wav、LB_CD1 (3).wav')).toBeVisible();
  await expect(page.getByText('LB_CD1 (4).wav', { exact: true })).toBeVisible();
  await expect(page.getByText(/1 个文件没配上任何一题/)).toBeVisible();

  await page.getByRole('button', { name: '导入 2 课' }).click();
  await expect(page).toHaveURL(/#\/lessons$/);
  const group = page.locator('details', { hasText: 'Aspekte neu C1' });
  await group.locator('summary').click();
  await expect(group.getByRole('link', { name: /Kapitel 1 · Modul 2 Aufgabe 2a/ })).toContainText('0:04');
});
