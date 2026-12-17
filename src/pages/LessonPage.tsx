// 一课的工作台。§4 的动线②～⑦全部在这里，按 tab 切换。
// 音频/素材状态是全页共享的，所以放在壳里而不是各个 tab 里各查一遍。
//
// ── 动线（SPEC §12.6）──
// 落地页从「切句」改成「通听」。以前打开一课的默认状态是**编辑模式** —— 五个 tab
// 平级排着，第一个是切句，而切句是一次性的准备工作，不是每天要做的事。
// 现在 tab 条只有每天走的那四个，顺序就是真实动线（通听 → 跟读 → 学词 → 听写），
// 切句收进页头的「⋯」。`#/lesson/<id>/sentences` 这个深链接照旧有效。
//
// 变更 98（§12.28）：页内那条「通听 | 跟读」tab 条与页头大标题一起撤掉 ——
// 通听 / 跟读就是底部（桌面是顶部）导航上的两个标签，课名挪进顶栏兼做换课的开关，
// 「⋯」跟着搬上去（components/LessonMenu.tsx）。这里只剩「这一课现在练不练得了」。
// 打开哪一课，哪一课就是「当前这一课」（app/currentLesson.ts）。

import { useEffect, useState } from 'react';
import { href, navigate, type LessonTab } from '@/app/router';
import { setCurrentLessonId } from '@/app/currentLesson';
import { useLessonStore, isMaterialMissing, isRehydratable } from '@/state/useLessonStore';
import { useAlignStore } from '@/state/useAlignStore';
import { rehydrateLesson } from '@/sources/importLesson';
import { hasTimings } from '@/align/apply';
import { harvestLesson } from '@/drill/harvest';
import { useSettingsStore } from '@/state/useSettingsStore';
import { scheduleDrillSync } from '@/sync/trigger';
import { bindPickedAudio, isMultiTrack, listedAudioFiles, restoreServerAudio } from '@/lesson/bindAudio';
import { SentencesTab } from './lesson/SentencesTab';
import { AlignStatus, AlignPanel } from './lesson/AlignStatus';
import { LessonNotes } from './lesson/LessonNotes';
import { ListenTab } from './lesson/ListenTab';
import { TranslationTab } from './lesson/TranslationTab';
import { ShadowingTab } from './lesson/ShadowingTab';
import { Banner, Button, EmptyState, FilePicker, Hint, Note, formatBytes, formatTime } from '@/components/ui';

export function LessonPage({ lessonId, tab }: { lessonId: string; tab: LessonTab }) {
  const lesson = useLessonStore((s) => s.lessons.find((l) => l.id === lessonId));
  const cache = useLessonStore((s) => s.caches[lessonId]);
  const loaded = useLessonStore((s) => s.loaded);
  const exists = !!lesson;
  const timed = lesson ? hasTimings(lesson.sentences) : false;

  // FR-22.14：对齐过的课，新词自动进速背。每课只跑一次（harvest.ts 记着），这里只管触发。
  useEffect(() => {
    if (!timed) return;
    const current = useLessonStore.getState().lessons.find((l) => l.id === lessonId);
    if (!current) return;
    const known = useSettingsStore.getState().settings.knownWords ?? [];
    void harvestLesson(current, known)
      .then((r) => {
        if (r.status === 'done' && r.added > 0) scheduleDrillSync();
      })
      .catch(() => undefined);
  }, [lessonId, timed]);

  // 打开哪一课，哪一课就是「当前这一课」—— 通听 / 跟读两个标签都指向它。
  useEffect(() => {
    if (exists) setCurrentLessonId(lessonId);
  }, [lessonId, exists]);

  if (!loaded) return <EmptyState>加载中…</EmptyState>;
  if (!lesson) return <EmptyState>找不到这一课。它可能已被删除。</EmptyState>;

  // 「⋯」里那几页（切句 / 译文 / 笔记 / 对齐）都不是「今天要练的那一下」：
  // 不占 tab 条，进去给一条明确的返回（§12.26）。
  const aside =
    tab === 'sentences' || tab === 'translation' || tab === 'notes' || tab === 'align';

  return (
    <div className="space-y-4">
      <header className="space-y-2 empty:hidden">
        {/*
          §12.26：头部只在「这一课现在练不了」时说话 —— 没有时间戳、正在对齐、
          这台设备跑不动。覆盖率与重对入口在「⋯ → 对齐」里，一切正常时这里一个字都没有。
        */}
        <AlignStatus lesson={lesson} />
      </header>

      {isMaterialMissing(cache) && <MissingMaterialBanner lessonId={lessonId} />}

      {aside ? (
        // 这两页不在 tab 条里（都是一次性的准备工作），所以给一条明确的返回。
        <>
          <Note tone="accent" action={<a className="underline" href={href({ name: 'lesson', lessonId, tab: 'listen' })}>回到通听</a>}>
            {tab === 'sentences'
              ? '切句是一次性的准备工作 —— 改完就不用再来。'
              : tab === 'translation'
                ? '译文贴一次就够 —— 之后它跟着这一课同步到别的设备。'
                : tab === 'notes'
                  ? '笔记跟着这一课同步 —— 写过之后，通听页底部会留一行可展开的「笔记」。'
                  : '对齐是一次性的准备工作 —— 对完这一课之后，这一页就不用再来了。'}
          </Note>
          {tab === 'sentences' && <SentencesTab lesson={lesson} cache={cache} />}
          {tab === 'translation' && <TranslationTab lesson={lesson} cache={cache} />}
          {tab === 'notes' && <LessonNotes lesson={lesson} standalone />}
          {tab === 'align' && <AlignPanel lesson={lesson} />}
        </>
      ) : (
        <>
          {tab === 'listen' && <ListenTab lesson={lesson} cache={cache} />}
          {tab === 'shadowing' && <ShadowingTab lesson={lesson} cache={cache} />}
        </>
      )}
    </div>
  );
}

/**
 * 打开这一课时已经自动补齐过一次的 lessonId。
 *
 * 模块级而不是组件状态：切 tab 会让这个组件重新挂载，用组件状态记的话，
 * 一次失败的补齐会在每次切 tab 时重跑 —— 每次都是 6~10MB。
 * StrictMode 在开发模式下把 effect 跑两遍，也靠这个集合挡住。
 */
const autoRehydrated = new Set<string>();

/**
 * FR-3.4：明确显示「素材未下载」，并给出补齐入口。绝不假装能播。
 *
 * FR-3.5a（§0 变更 34）：DW 来源的课程**打开就自动补齐**，不用先绕去「来源」页。
 * 理由是同步落地之后这条路成了常态而不是例外：桌面导入 → 手机上课程自己出现（FR-11.19）
 * → 缺的只有音频和原文这两样按设计不同步的东西。让人在这里读一句「去『来源』页补齐」
 * 再自己找过去，是把一个纯机械的步骤留给人做。
 *
 * 代价说清楚：它会在移动网络下直接开始下 6~10MB。取舍是「练不了」比「省流量」更疼 ——
 * 而且下载中横幅一直在，不是偷偷进行。
 *
 * 它是「拦路」那一档（§12.3）：这一页现在真的做不了，所以有底色、有标题、有出口。
 */
export function MissingMaterialBanner({ lessonId }: { lessonId: string }) {
  const lesson = useLessonStore((s) => s.lessons.find((l) => l.id === lessonId))!;
  const enqueueAlign = useAlignStore((s) => s.enqueue);
  const phone = useAlignStore((s) => s.phone);
  const remote = useAlignStore((s) => s.remote);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** 文稿 hash 变了（FR-3.7）：那两个选项的界面在「来源」页，这里只能把人送过去。 */
  const [needsDecision, setNeedsDecision] = useState(false);

  const rehydratable = isRehydratable(lesson);
  /** 变更 69：手动导入的课，音频在同步服务器上 */
  const fromServer = lesson.source.type === 'manual' && lesson.audioRef !== undefined;

  const rehydrate = async () => {
    setBusy(true);
    setMessage(null);
    setNeedsDecision(false);
    try {
      if (fromServer) {
        const { realigned } = await restoreServerAudio(lesson);
        setMessage(
          realigned
            ? phone && !remote
              ? '音频下载好了。这一课还没有时间戳 —— 手机上不自己算对齐，登录同步后由服务器算，或者在桌面上对一次会同步回来。'
              : '音频下载好了，正在自动对齐（进度在页面底部）。'
            : '音频下载好了。时间戳是同步来的，不用重对。',
        );
        return;
      }
      const outcome = await rehydrateLesson(lesson);
      if (outcome.manuscriptChanged) {
        setNeedsDecision(true);
        setMessage('DW 改过稿：音频补齐了，但正文要你选一条路（重切还是保留旧标注）。');
      } else if (outcome.audioError) {
        setMessage(`音频没抓到：${outcome.audioError}`);
      } else if (!hasTimings(lesson.sentences) || outcome.audioChanged) {
        // 只有「压根没有时间戳」和「音频换过了」才值得对齐，见 align/apply.ts 的 hasTimings。
        enqueueAlign(lessonId);
        setMessage(
          phone && !remote
            ? '素材已补齐。这一课还没有时间戳 —— 手机上不自己算对齐，登录同步后由服务器算，或者在桌面上对一次会同步回来。'
            : '素材已补齐，正在自动对齐（进度在页面底部）。',
        );
      } else {
        setMessage('素材已补齐。时间戳是同步来的，不用重对。');
      }
    } catch (err) {
      setMessage(`补齐失败：${err instanceof Error ? err.message : err}`);
    } finally {
      setBusy(false);
    }
  };

  const multiTrack = isMultiTrack(lesson);

  const pickAudio = async (files: File[]) => {
    if (files.length === 0) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await bindPickedAudio(lesson, files);
      if (!result.ok) {
        setMessage(`还缺这几个文件：${result.missing.join('、')}。要一次全部选上，按原来的顺序拼。`);
        return;
      }
      const { duration, mismatch } = result.outcome;
      // FR-3.6a：绑的是同一份音频就不重对 —— 时间戳是桌面算好、同步过来的那一份。
      setMessage(
        mismatch
          ? `已绑定，但时长不匹配（原 ${formatTime(lesson.audioDuration, 0)} vs 新 ${formatTime(duration, 0)}），正在重新对齐。`
          : result.realigned
            ? `已绑定：${result.fileName}，正在自动对齐（进度在页面底部）。`
            : `已绑定：${result.fileName}。时间戳是同步来的，不用重对。`,
      );
    } catch (err) {
      setMessage(`绑定失败：${err instanceof Error ? err.message : err}`);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!rehydratable || autoRehydrated.has(lessonId)) return;
    // 离线时不试：失败之后这一课在本次会话里就不再自动补了，白占一次机会。
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    autoRehydrated.add(lessonId);
    void rehydrate();
    // rehydrate 只依赖 lessonId 那一课；依赖数组刻意只写 lessonId，
    // 否则 store 每次刷新都会重建 rehydrate 并让这个 effect 再跑一遍。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lessonId, rehydratable]);

  return (
    <Banner
      tone="warn"
      title={busy ? '正在补齐素材…' : '素材未下载 —— 播放相关的功能全部不可用'}
      action={
        <>
          <FilePicker accept="audio/*" onPickMany={(files) => void pickAudio(files)}>
            {multiTrack ? `选这 ${listedAudioFiles(lesson).length} 个音频文件…` : '选本地音频文件…'}
          </FilePicker>
          {rehydratable && !needsDecision && (
            <Button disabled={busy} onClick={() => void rehydrate()}>
              {busy ? '补齐中…' : fromServer ? '重新下载' : '重新抓取'}
            </Button>
          )}
          {needsDecision && <Button onClick={() => navigate({ name: 'sources' })}>去「来源」页处理</Button>}
        </>
      }
    >
      <p>
        {busy
          ? fromServer
            ? `从同步服务器下载音频（${formatBytes(lesson.audioRef!.bytes)}）。`
            : '照标注层里记着的下载地址重新抓页面和音频（6~10MB）。'
          : fromServer
            ? '这一课的音频在同步服务器上，打开就会自动下载。'
            : rehydratable
              ? '这一课来自 DW，可以按 lesson id 重新抓取。'
              : multiTrack
                ? `这一课是几轨拼起来的，要把这几个文件一起选上：${listedAudioFiles(lesson).join('、')}。`
                : '这一课是手动导入的，音频还没传到同步服务器上（登录同步后会自动传），这台设备上要重新选择本地音频文件。'}
      </p>
      {message && <Hint tone="warn">{message}</Hint>}
    </Banner>
  );
}
