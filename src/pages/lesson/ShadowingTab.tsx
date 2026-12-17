// FR-6 跟读模式 —— §9 里排在最前面的界面，因为它每次都会用。
//
// 只在**已标注**的句子间循环（FR-6.4）：未标注句没有区间，播不了，
// 混进队列就会变成「点了没声音」的死角（§3.3 R3）。

import { useEffect, useMemo, useRef, useState } from 'react';
import { audioPlayer } from '@/audio/player';
import { useAudioTime, useLessonAudio } from '@/audio/useLessonAudio';
import { ShadowingMachine, type PlayRange, type ShadowingState } from '@/audio/shadowing';
import { MicEcho, describeMicError, echoSupported } from '@/audio/echo';
import { annotatedSentences, resolveRange } from '@/lesson/timing';
import { activeTokenAt, buildKaraoke, type KaraokeLine } from '@/lesson/karaoke';
import { displayNumbers } from '@/lesson/sentences';
import { clearLocalShadowingAt, resumeShadowingAt, saveLocalShadowingAt } from '@/lesson/shadowingProgress';
import { SpeakerMark } from '@/components/SpeakerPicker';
import { hasTranslations } from '@/lesson/translation';
import { useLessonStore } from '@/state/useLessonStore';
import { useSettingsStore } from '@/state/useSettingsStore';
import { PLAYBACK_RATES, RateSwitch } from '@/components/AudioBar';
import { Banner, Button, Card, Disclosure, EmptyState, Hint, IconButton, Toggle, field } from '@/components/ui';
import { FlagIcon, ReplayIcon, SkipIcon } from '@/components/controlIcons';
import { keepCentered } from '@/components/keepCentered';
import { useBottomInset } from '@/components/bottomLayer';
import { setFocus } from '@/app/focus';
import type { Lesson, LessonCache } from '@/types/models';

export function ShadowingTab({ lesson }: { lesson: Lesson; cache: LessonCache | undefined }) {
  const audio = useLessonAudio(lesson.id);
  const patchLesson = useLessonStore((s) => s.patchLesson);
  const { settings, update } = useSettingsStore();
  const [difficultOnly, setDifficultOnly] = useState(false);
  const [state, setState] = useState<ShadowingState>({
    phase: 'idle',
    position: -1,
    repeatsLeft: 0,
    gapStartedAt: 0,
    gapMs: 0,
    pass: 0,
    recording: false,
  });

  // FR-6.8：录音回放。麦克风在「开始跟读」时打开、「停止」时关掉 —— 不跟读的时候
  // 浏览器标签上不该一直亮着那个红点。
  const echoRef = useRef<MicEcho>(null);
  if (!echoRef.current) echoRef.current = new MicEcho();
  const echo = echoRef.current;
  const [canEcho, setCanEcho] = useState(false);
  const [micOpen, setMicOpen] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void echoSupported().then((ok) => !cancelled && setCanEcho(ok));
    return () => {
      cancelled = true;
    };
  }, []);

  const machineRef = useRef<ShadowingMachine>(null);
  if (!machineRef.current) machineRef.current = new ShadowingMachine({ player: audioPlayer, echo });
  const machine = machineRef.current;

  // FR-6.11：练到第几句。本机那份每换一句就写，`Lesson.shadowingAt` 只在停下来时写一次
  // （理由见 lesson/shadowingProgress.ts）。
  const [savedIndex, setSavedIndex] = useState<number | null>(() =>
    resumeShadowingAt(lesson.id, lesson.shadowingAt),
  );
  const savedRef = useRef<number | null>(savedIndex);
  savedRef.current = savedIndex;
  // 每次渲染重新赋值，所以卸载时拿到的永远是最新的那份 lesson / savedIndex，不会读到闭包里的旧值。
  const flushRef = useRef<() => void>(() => {});
  flushRef.current = () => {
    const at = savedRef.current;
    if (at === null || at === lesson.shadowingAt) return;
    void patchLesson(lesson.id, (current) => ({ ...current, shadowingAt: at }));
  };

  const stopAll = () => {
    machine.pause(); // 不是 stop()：停下来也要记得停在哪一句
    echo.close();
    setMicOpen(false);
    flushRef.current();
  };
  const stopAllRef = useRef(stopAll);
  stopAllRef.current = stopAll;

  useEffect(() => machine.subscribe(setState), [machine]);
  useEffect(
    () => () => {
      flushRef.current();
      machine.stop();
      echo.close();
    },
    [machine, echo],
  );

  // iOS 上「关掉 app」不会走 React 的卸载，只有 pagehide。本机那份每句都写过了，
  // 这里补的是同步那一份 —— 来不及落盘也不要紧，下次停下来还会写。
  useEffect(() => {
    const onHide = () => flushRef.current();
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, []);

  const echoOn = canEcho && settings.shadowingEcho;

  const start = (position: number) => {
    // 先起播再要麦克风：iOS 的第一次 play() 必须留在这次点击的同步段里，
    // 等权限弹窗回来手势就断了。麦克风打开之前的那几遍按普通间隔走（见下面 setQueue 的 `echo`），
    // 通常第一句还没放完它就开好了。
    machine.start(position);
    if (!echoOn || echo.isOpen) return;
    setMicError(null);
    echo.open().then(
      () => setMicOpen(true),
      (err: unknown) => setMicError(describeMicError(err)),
    );
  };

  const numbers = useMemo(() => displayNumbers(lesson.sentences), [lesson.sentences]);
  // FR-19.4：跟读时的中文和通听共用一个开关 —— 「今天想不想看中文」不该在两页上各答一次。
  const translated = useMemo(() => hasTranslations(lesson.sentences), [lesson.sentences]);

  // FR-6.9：原句播放时的逐词高亮，形状与通听同一套（§12.17）。
  // 整课算一次就够 —— 它只依赖句子和音频时长，和「现在播到哪一句」无关。
  const karaoke = useMemo(
    () => buildKaraoke(lesson.sentences, lesson.audioDuration),
    [lesson.sentences, lesson.audioDuration],
  );
  const anyWordTimes = useMemo(() => karaoke.some((l) => l.hasWords), [karaoke]);

  const queue = useMemo<PlayRange[]>(() => {
    return annotatedSentences(lesson.sentences)
      .filter((s) => !difficultOnly || s.markedDifficult)
      .map((s) => {
        const range = resolveRange(lesson.sentences, s.index, lesson.audioDuration)!;
        return { sentenceIndex: s.index, start: range.start, end: range.end };
      });
  }, [lesson.sentences, lesson.audioDuration, difficultOnly]);

  useEffect(() => {
    machine.setQueue(queue, {
      gapRatio: settings.shadowingGapRatio,
      repeat: settings.shadowingRepeat,
      // 麦克风没打开就不进录音那一遍 —— 否则界面上写着「录音中」，结束后却什么都不放。
      echo: echoOn && micOpen,
    });
  }, [machine, queue, settings.shadowingGapRatio, settings.shadowingRepeat, echoOn, micOpen]);

  // 跟读中途把开关关掉：麦克风立刻还回去。
  useEffect(() => {
    if (!echoOn) {
      echo.close();
      setMicOpen(false);
    }
  }, [echoOn, echo]);

  // §3.2：手机锁屏/切后台会打断循环。暂停并保留位置，不做后台播放。
  // （从前这里调的是 `stop()`，位置当场清零 —— 「看一眼消息回来又从第一句开始」就是它，变更 92。）
  useEffect(() => {
    const onHidden = () => {
      if (!document.hidden) return;
      machine.pause();
      echo.close();
      setMicOpen(false);
      flushRef.current();
    };
    document.addEventListener('visibilitychange', onHidden);
    return () => document.removeEventListener('visibilitychange', onHidden);
  }, [machine, echo]);

  // 机器里正在（或刚刚停在）哪一句；页面是新打开的就退回记下来的那一句。
  const liveIndex = machine.current()?.sentenceIndex ?? null;
  const currentSentenceIndex = liveIndex ?? savedIndex;

  useEffect(() => {
    if (liveIndex === null) return;
    setSavedIndex(liveIndex);
    saveLocalShadowingAt(lesson.id, liveIndex);
  }, [liveIndex, lesson.id]);

  // 跟读时让当前句一直待在屏幕中间（FR-6.12 / §12.27）。
  //
  // 只在**真的在跟读**时管（phase 不是 idle）—— 停着的时候人多半正在翻别的句子，
  // 那会儿把他拽回来只会碍事。判据在 keepCentered.ts 里：偏了才滚，正好就不动。
  const cardRef = useRef<HTMLDivElement>(null);
  const running = state.phase !== 'idle';
  const bottomInset = useBottomInset();

  // §12.28：跟读一开始就进「专注」—— 底部标签栏让位，顶栏只剩「× 停下」。
  // 停下来、离开这一页都要把它交回去，否则别的页面上标签栏也会一直不见。
  useEffect(() => {
    if (!running) return;
    setFocus({ stop: () => stopAllRef.current() });
    return () => setFocus(null);
  }, [running]);
  useEffect(() => {
    if (!running) return;
    // 等这一帧画完再量 —— 卡片的高度跟着句子长短变，换句那一刻量的是上一句的尺寸。
    // 滚完之后还要再看一眼：平滑滚动会被掐断在半路（变更 96），keepCentered 负责补。
    let cancel = () => {};
    const id = requestAnimationFrame(() => {
      cancel = keepCentered(() => cardRef.current);
    });
    return () => {
      cancelAnimationFrame(id);
      cancel();
    };
    // bottomInset 也算：跟读到一半底部浮层变高（对齐失败的横幅、对齐条展开），
    // 可视区矮了一截，同一句也得重新放回中间（变更 96）。
  }, [running, currentSentenceIndex, bottomInset]);

  // 折叠块的摘要：不展开也看得见现在是什么设置。
  const settingsSummary = [
    difficultOnly ? '只练困难句' : '练全部',
    settings.shadowingRepeat === 0 ? '手动推进' : `每句 ${settings.shadowingRepeat} 遍`,
    `间隔 ×${settings.shadowingGapRatio}`,
    canEcho && settings.shadowingEcho ? '录音回放' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  // 记下来的那一句在当前队列里的位置（「只练困难句」会换掉整个队列，所以每次重新找）。
  const resumePosition = savedIndex === null ? -1 : queue.findIndex((r) => r.sentenceIndex === savedIndex);
  const canResume = resumePosition > 0;

  const restart = () => {
    clearLocalShadowingAt(lesson.id);
    setSavedIndex(null);
    start(0);
  };

  const toggleDifficult = (index: number | null) => {
    if (index === null) return;
    void patchLesson(lesson.id, (current) => ({
      ...current,
      sentences: current.sentences.map((s) =>
        s.index === index ? { ...s, markedDifficult: !s.markedDifficult } : s,
      ),
    }));
  };

  const changeRate = (delta: number) => {
    const pos = PLAYBACK_RATES.indexOf(settings.playbackRate as (typeof PLAYBACK_RATES)[number]);
    const next = PLAYBACK_RATES[Math.min(PLAYBACK_RATES.length - 1, Math.max(0, (pos < 0 ? 2 : pos) + delta))];
    audioPlayer.setRate(next);
    void update({ playbackRate: next });
  };

  // FR-6.5 快捷键。输入框里不拦截 —— 这个 tab 没有输入框，但设置面板有数字框。
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA'].includes(target.tagName)) return;
      switch (e.key) {
        case ' ': e.preventDefault(); machine.replay(); break;
        // 主按钮（§12.28）：录音时就是「读完了」（FR-6.8：桌面上手在键盘上，读完一句去点鼠标太别扭），
        // 其余几步是「跳过这一步」。
        case 'Enter': if (state.phase !== 'idle') { e.preventDefault(); machine.skip(); } break;
        case 'Escape': if (state.phase !== 'idle') { e.preventDefault(); stopAll(); } break;
        case 'ArrowRight': e.preventDefault(); machine.next(); break;
        case 'ArrowLeft': e.preventDefault(); machine.previous(); break;
        case 'd': case 'D': e.preventDefault(); toggleDifficult(currentSentenceIndex); break;
        case '+': case '=': e.preventDefault(); changeRate(1); break;
        case '-': e.preventDefault(); changeRate(-1); break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (audio.status === 'ready' && queue.length === 0) {
    return (
      <EmptyState>
        {difficultOnly
          ? '还没有标记为困难的句子。跟读时按 D 标记跟不上的那几句。'
          : '这一课还没有任何时间戳 —— 自动对齐还没跑过或没跑成。去「⋯ → 对齐」里对一次。'}
        <div className="mt-3">
          <Button onClick={() => setDifficultOnly(false)} disabled={!difficultOnly}>
            看全部已对齐句
          </Button>
        </div>
      </EmptyState>
    );
  }

  return (
    <div className="space-y-3">
      {audio.status !== 'ready' && (
        <Banner tone="warn" title="音频不可用，跟读无法开始">
          {audio.error && <p>{audio.error}</p>}
        </Banner>
      )}

      {/*
        这一排是**开练之前**调一次的东西（§12.27）：手机上它要占掉三四行，
        把句子卡片直接推出一屏之外 —— 而跟读时手是腾不出来的。收进折叠块，
        摘要里把当前值摆出来，不展开也知道现在是什么设置。
      */}
      <Disclosure summary={settingsSummary}>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-ui">
          <input
            type="checkbox"
            checked={difficultOnly}
            onChange={(e) => setDifficultOnly(e.target.checked)}
          />
          只练标记为困难的句子
        </label>
        <label className="flex items-center gap-2 text-ui">
          每句重复
          <input
            type="number"
            min={0}
            className={`${field} w-16 px-2 py-1`}
            value={settings.shadowingRepeat}
            onChange={(e) => void update({ shadowingRepeat: Math.max(0, Number(e.target.value) || 0) })}
          />
          <span className="text-muted">次（0 = 无限，手动推进）</span>
        </label>
        <label className="flex items-center gap-2 text-ui">
          静默间隔 ×
          <input
            type="number"
            min={0.2}
            step={0.1}
            className={`${field} w-16 px-2 py-1`}
            value={settings.shadowingGapRatio}
            onChange={(e) => void update({ shadowingGapRatio: Number(e.target.value) || 1.2 })}
          />
        </label>
        {canEcho && (
          <label className="flex items-center gap-2 text-ui">
            <input
              type="checkbox"
              checked={settings.shadowingEcho}
              onChange={(e) => void update({ shadowingEcho: e.target.checked })}
            />
            录音并回放
          </label>
        )}
      </div>
      </Disclosure>

      {echoOn && micError && <Hint>{micError}</Hint>}

      {/* 没有词级时间戳时明说一句 —— 否则「跟读里没有高亮」会被当成界面坏了来报。 */}
      {queue.length > 0 && !anyWordTimes && (
        <Hint>这一课只有句级时间戳，所以没有逐词高亮 —— 去「⋯ → 对齐」里重跑一次才会有词级时间。</Hint>
      )}

      <div ref={cardRef} data-testid="shadowing-card">
        <CurrentSentenceCard
          lesson={lesson}
          karaoke={karaoke}
          state={state}
          sentenceIndex={currentSentenceIndex}
          displayNumber={currentSentenceIndex !== null ? numbers.get(currentSentenceIndex) : undefined}
          showTranslation={translated && settings.showTranslation}
          echoOn={echoOn && micOpen}
        />
      </div>

      {/*
        §12.28：**一个主按钮，字跟着步骤走**。跟读时手和眼睛都在句子上，
        一排七八个按钮要先找、再点；这里只问一件事 ——「这一步我好了，往下走」。
        停下在顶栏（「× 停下」，或 Esc），不跟主按钮挤在一起：误按的代价太不一样。
      */}
      {state.phase === 'idle' ? (
        <div className="flex flex-wrap items-center gap-2">
          {/* FR-6.11：接着上次练。不自动续播 —— iOS 上没有手势就起不了播，
              按钮上写明从第几句开始，比「打开就响」更容易看懂。 */}
          <Button
            variant="primary"
            className="min-h-12 flex-1 sm:flex-none"
            disabled={audio.status !== 'ready'}
            onClick={() => start(canResume ? resumePosition : 0)}
          >
            {canResume
              ? `继续跟读（第 ${savedIndex !== null ? (numbers.get(savedIndex) ?? '—') : '—'} 句）`
              : '开始跟读'}
          </Button>
          {canResume && (
            <Button disabled={audio.status !== 'ready'} onClick={restart}>
              从头开始
            </Button>
          )}
        </div>
      ) : (
        <StepButton state={state} onSkip={() => machine.skip()} />
      )}

      {/* §12.30：换句三键收成一组图标（跟播放条同一套「上一句 / 下一句」），标困难是一面旗子：
          标过是实心的、坐进浅色底。变速和中文开关放第二组。字没了，名字还在 aria-label 里。 */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex items-center gap-0.5 rounded-full bg-sunken p-0.5">
          <IconButton label="上一句" onClick={() => machine.previous()}>
            <SkipIcon className="size-5" back />
          </IconButton>
          <IconButton label="重播" title="重播（Space）" onClick={() => machine.replay()}>
            <ReplayIcon className="size-5" />
          </IconButton>
          <IconButton label="下一句" onClick={() => machine.next()}>
            <SkipIcon className="size-5" />
          </IconButton>
        </div>
        {(() => {
          const marked =
            currentSentenceIndex !== null && !!lesson.sentences[currentSentenceIndex]?.markedDifficult;
          return (
            <button
              type="button"
              aria-pressed={marked}
              title="标成困难句（D）"
              onClick={() => toggleDifficult(currentSentenceIndex)}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-full pr-3.5 pl-3 text-ui transition-colors ${
                marked ? 'bg-warn-soft font-medium text-warn' : 'text-muted ring-1 ring-line ring-inset hover:text-ink'
              }`}
            >
              <FlagIcon className="size-4" filled={marked} />
              标困难
            </button>
          );
        })()}
        <RateSwitch rate={settings.playbackRate} onChange={(r) => void update({ playbackRate: r })} />
        {translated && (
          <Toggle on={settings.showTranslation} onChange={(v) => void update({ showTranslation: v })}>
            显示中文
          </Toggle>
        )}
      </div>

      {/* 快捷键只对有键盘的人有用：手机上这一行只剩「队列几句」。 */}
      <Hint>
        队列 {queue.length} 句
        <span className="hidden sm:inline">
          {' '}· Enter 主按钮 · Space 重播 · ←/→ 换句 · D 标困难 · +/- 变速 · Esc 停下。变速即时生效，不重启当前句。
        </span>
      </Hint>
    </div>
  );
}

function CurrentSentenceCard({
  lesson,
  karaoke,
  state,
  sentenceIndex,
  displayNumber,
  showTranslation,
  echoOn,
}: {
  lesson: Lesson;
  karaoke: KaraokeLine[];
  state: ShadowingState;
  sentenceIndex: number | null;
  displayNumber: number | undefined;
  showTranslation: boolean;
  echoOn: boolean;
}) {
  const sentence = sentenceIndex !== null ? lesson.sentences[sentenceIndex] : undefined;
  const line = sentence ? karaoke.find((l) => l.index === sentence.index) : undefined;
  // **只有原句在响的时候才跟着走**（FR-6.9）：回放自己那一遍（echo）用的是另一个
  // 音频元素，主播放器是停着的，时间停在上一句的末尾 —— 不关掉的话会有一个词
  // 僵在那里亮着，看起来像卡住了。静默间隔（gap）那一遍也要整句都不亮：
  // 那是该自己开口的时候，屏幕上没有「现在读到这里」这回事。
  const live = state.phase === 'playing' || state.phase === 'reprise';

  return (
    <Card className="space-y-3 p-6">
      {state.phase !== 'idle' && <StepIndicator phase={state.phase} echoOn={echoOn} />}
      {sentence ? (
        <>
          <div className="flex items-baseline gap-3">
            <span className="text-note text-faint">第 {displayNumber ?? '—'} 句</span>
            {sentence.markedDifficult && (
              <span className="inline-flex items-center gap-1 rounded-full bg-warn-soft px-2.5 py-0.5 text-note font-medium text-warn">
                <FlagIcon className="size-3.5" filled />
                困难
              </span>
            )}
            {/* 停着的时候不报遍数 —— 那时 pass 还是 0，「第 0 遍 · 还剩 0 遍」只会让人以为坏了。
                换成一句话说清这张卡为什么已经有内容：它是上次停下的地方（FR-6.11）。 */}
            {state.phase === 'idle' ? (
              <span className="text-note text-faint">停在这一句</span>
            ) : (
              <span className="text-note text-faint">
                第 {state.pass} 遍 · {state.repeatsLeft === Infinity ? '手动推进' : `还剩 ${state.repeatsLeft} 遍`}
              </span>
            )}
          </div>
          {line?.hasWords ? (
            <KaraokeSentence line={line} speaker={sentence.speaker} live={live} />
          ) : (
            <p className="text-de">
              <SpeakerMark speaker={sentence.speaker} />
              {sentence.text}
            </p>
          )}
          {showTranslation && sentence.translation && (
            <p className="whitespace-pre-line text-ui text-muted">{sentence.translation}</p>
          )}
        </>
      ) : (
        <p className="text-faint">按「开始跟读」进入循环。</p>
      )}

      {state.recording ? <RecordingNote /> : <GapCountdown state={state} />}
    </Card>
  );
}

/**
 * FR-6.9：当前句的逐词高亮。
 *
 * 单独拆成一个组件，是因为它要逐帧重渲染（useAudioTime 每个 rAF 发一次）——
 * 放进 CurrentSentenceCard 里的话，那张卡连同录音按钮、倒计时条每帧都要重算一遍。
 *
 * 配色照抄 §12.17：当前词是 warn **实底反白**，不是 warn-soft，也不许只靠字重区分
 * （变更 58 的教训：iPhone 的 SF Pro 上一档字重几乎看不出来）。
 * 这里不做点击跳转 —— 跟读是机器在推进队列，点一下跳走会把循环打乱。
 */
function KaraokeSentence({
  line,
  speaker,
  live,
}: {
  line: KaraokeLine;
  speaker: string | undefined;
  live: boolean;
}) {
  const time = useAudioTime();
  const active = live ? activeTokenAt(line, time) : null;

  return (
    <p className="text-de">
      <SpeakerMark speaker={speaker} />
      {line.tokens.map((token, i) => (
        <span
          key={token.start}
          data-active={i === active ? '' : undefined}
          className={i === active ? 'rounded-ctl bg-warn font-medium text-surface' : undefined}
        >
          {token.text}
        </span>
      ))}
    </p>
  );
}

/**
 * §12.28：这一句走到第几步。四步是「听原句 → 跟着读 → 听自己 → 再听原句」，
 * 没开录音回放时只有前两步 —— 后两步根本不会发生，摆出来只会让人等一个不来的步骤。
 * 换句那一秒（break）哪一步都不亮：上一句走完了，下一句还没开口。
 */
const STEPS = ['听原句', '跟着读', '听自己', '再听原句'] as const;
const STEP_OF: Partial<Record<ShadowingState['phase'], number>> = { playing: 0, gap: 1, echo: 2, reprise: 3 };

function StepIndicator({ phase, echoOn }: { phase: ShadowingState['phase']; echoOn: boolean }) {
  const steps = echoOn ? STEPS : STEPS.slice(0, 2);
  const at = STEP_OF[phase] ?? -1;
  return (
    <ol aria-label="这一句的步骤" className="flex flex-wrap items-center gap-1 text-note">
      {steps.map((step, i) => (
        <li key={step} className="flex items-center gap-1">
          {i > 0 && <span aria-hidden className="h-px w-3 bg-line-strong" />}
          <span
            aria-current={i === at ? 'step' : undefined}
            className={
              i === at
                ? 'rounded-full bg-accent px-2.5 py-0.5 font-medium text-accent-ink shadow-sm'
                : i < at
                  ? 'rounded-full bg-accent-soft px-2.5 py-0.5 text-accent'
                  : 'px-2.5 py-0.5 text-faint'
            }
          >
            {step}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** 主按钮在每一步上写什么。每一步「跳过」之后怎么接，见 ShadowingMachine.skip()。 */
export function stepButtonLabel(state: Pick<ShadowingState, 'phase' | 'recording'>): string {
  switch (state.phase) {
    case 'playing':
      return '跳过，直接读';
    case 'gap':
      return state.recording ? '读完了' : '跳过';
    case 'break':
      return '下一句';
    default:
      return '跳过';
  }
}

/**
 * 跟读中的那一个主按钮。录音时它换成红色并「呼吸」——
 * 一眼就知道现在在录，也知道念完了点哪里（FR-6.8）。
 */
function StepButton({ state, onSkip }: { state: ShadowingState; onSkip: () => void }) {
  const label = stepButtonLabel(state);
  if (state.recording) {
    return (
      <button
        type="button"
        onClick={onSkip}
        className="flex min-h-12 w-full items-center justify-center gap-3 rounded-full border border-danger bg-danger-soft px-4 py-3 text-ui font-medium text-danger"
      >
        <span aria-hidden className="relative flex h-3 w-3">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-danger opacity-60" />
          <span className="relative inline-flex h-3 w-3 rounded-full bg-danger" />
        </span>
        {label}
      </button>
    );
  }
  return (
    <Button variant="primary" className="min-h-12 w-full" onClick={onSkip}>
      {label}
    </Button>
  );
}

/** 录音那一遍没有倒计时（FR-6.8）：只说一句现在在录、念完了怎么收尾。 */
function RecordingNote() {
  return <p className="text-note text-danger">录音中 —— 跟读完点「读完了」（Enter）听自己</p>;
}

/** FR-6.6：静默间隔要有看得见的倒计时 —— 让人知道该开口了。用 rAF 自己画，机器不逐帧发状态。 */
function GapCountdown({ state }: { state: ShadowingState }) {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (state.phase !== 'gap') {
      setProgress(0);
      return;
    }
    let raf = 0;
    const tick = () => {
      const elapsed = Date.now() - state.gapStartedAt;
      setProgress(Math.min(1, elapsed / state.gapMs));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [state.phase, state.gapStartedAt, state.gapMs]);

  if (state.phase === 'echo') {
    return (
      <div className="space-y-1">
        <div className="h-2 rounded-full bg-accent-soft">
          <div className="h-2 w-full rounded-full bg-accent opacity-60" />
        </div>
        <p className="text-note text-accent">回放你刚才的跟读 —— 和原句比一比</p>
      </div>
    );
  }

  if (state.phase === 'reprise') {
    return (
      <div className="space-y-1">
        <div className="h-2 rounded-full bg-sunken">
          <div className="h-2 w-full rounded-full bg-accent" />
        </div>
        <p className="text-note text-accent">再听一遍原句 —— 刚听完自己，对照着听</p>
      </div>
    );
  }

  if (state.phase !== 'gap') {
    return (
      <div className="h-2 rounded-full bg-sunken">
        <div className={`h-2 rounded-full ${state.phase === 'playing' ? 'w-full bg-accent' : 'w-0'}`} />
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <div className="h-2 overflow-hidden rounded-full bg-ok-soft">
        <div className="h-2 bg-ok transition-none" style={{ width: `${(1 - progress) * 100}%` }} />
      </div>
      <p className="text-note text-ok">
        现在跟读 —— 还有 {((1 - progress) * (state.gapMs / 1000)).toFixed(1)} 秒
      </p>
    </div>
  );
}
