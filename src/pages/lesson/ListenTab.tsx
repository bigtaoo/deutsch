// FR-5 通听：全篇连续播放，默认盲听（§12.28，变更 98）。
//
// 盲听不是「什么都不显示」：大字的「第 N 句 / 共 M 句」+ 一条句子进度条（听过的、正在听的、
// 还没听的），点一格就从那一句开始。人知道自己在哪儿，但看不到字 —— 文本仍然要
// 主动切到「看文本」才出来。这一档**按句订阅**播放位置：句子不换就不重渲染。
//
// FR-5.2 的关键是**不做假装的伪同步**：只有真的有时间戳的句子会随进度高亮，
// 其余保持中性。按字数估算位置的「伪同步」会让人误以为对齐已经做过了。
//
// 展开之后是逐词高亮（卡拉OK / Spotify 那种）：句级高亮告诉你「读到第几句」，
// 词级高亮才告诉你「读到句子里的哪儿」—— 而这个应用的全部目的是听觉识别，
// 「听到的这一串音是屏幕上的哪个词」正是要练的那一步。数据是自动对齐顺带算出来的
// 词级时间戳（Sentence.words），没有额外代价。
//
// 逐词高亮时这个组件每帧都会重渲染（useAudioTime 走 rAF），所以每一行都是 memo 的：
// 一帧里真正变的只有「上一行」和「当前行」两行。
//
// 而**文本折叠着的时候一帧都不订阅**（变更 93）：折叠时根本没有高亮可画，
// 可这一页原来照样每秒重渲染 60 次 —— 连带播放条每帧量一次自己的高度、
// 往 :root 上写一次 CSS 变量，整页样式跟着重算。实测「播放时每秒强制布局 60 次，
// 文本折叠着也一样」，正是「学久了越来越卡」里能指出来的那一条。

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLessonAudio, useAudioPlaying, useAudioTime } from '@/audio/useLessonAudio';
import { audioPlayer } from '@/audio/player';
import { flaggedByConfidence, toggleTimingChecked } from '@/align/apply';
import { activeAt, buildKaraoke, type KaraokeLine } from '@/lesson/karaoke';
import { nextLineStart, prevLineStart, useActiveLine } from './blindListen';
import { displayNumbers } from '@/lesson/sentences';
import { SpeakerMark } from '@/components/SpeakerPicker';
import { hasTranslations } from '@/lesson/translation';
import { AudioBar } from '@/components/AudioBar';
import { LessonNotes } from './LessonNotes';
import { useLoopPlayback } from './loop';
import { followScrollTarget, pageLiftTarget } from './followScroll';
import { Button, Hint } from '@/components/ui';
import { useSettingsStore } from '@/state/useSettingsStore';
import { useLessonStore } from '@/state/useLessonStore';
import type { Lesson, LessonCache } from '@/types/models';

// 手动滚动之后多久自动回到当前句。短到不用等，长到够看完上面那一两句。
const RESUME_MS = 5000;

/**
 * 「先不看文本听一遍」那一句**只说一次**（§12.26，变更 93）。
 *
 * 它是一句劝告，不是状态：劝住了一次之后，它就只剩噪音 —— 而练习页上常驻的噪音
 * 教会人的只有视而不见。记在本机 localStorage，不进设置、不同步：
 * 换一台设备等于换一个还没被劝过的人。
 */
const HINT_KEY = 'deutsch.listenHintSeen';

function hintSeen(): boolean {
  try {
    return localStorage.getItem(HINT_KEY) === '1';
  } catch {
    // 读不到（隐私模式、jsdom 的不透明源）：当作已经说过 —— 宁可少说一句。
    return true;
  }
}

function markHintSeen(): void {
  try {
    localStorage.setItem(HINT_KEY, '1');
  } catch {
    // 存不下：这次会话里照样只说一次（下面那个 state 是一次性的）
  }
}

export function ListenTab({ lesson }: { lesson: Lesson; cache: LessonCache | undefined }) {
  const audio = useLessonAudio(lesson.id);
  useLoopPlayback(lesson, audio);
  const [expanded, setExpanded] = useState(false);
  // 折叠时不订阅：没有展开就没有高亮，播放位置这一页一个字都用不上。
  const time = useAudioTime({ enabled: expanded });
  const [follow, setFollow] = useState(true);
  // 手动滚动只是**暂时**接管（往回看一眼上文），不是关掉跟随 —— 停手几秒就自己回到当前句。
  // 旧行为是滚一下就永久变成「不跟随」，而这件事每次展开文本时几乎必然发生一次：
  // 于是默认值写着 true，用户看到的却总是「不跟随」，文本从此一动不动。
  const [paused, setPaused] = useState(false);
  // 「只说一次」：挂载时取一次本机标记，然后立刻把标记打上 —— 这一次会话里它还在，
  // 下次打开任何一课的通听就不再出现。
  const [showHint] = useState(() => !hintSeen());
  useEffect(markHintSeen, []);
  const { settings, update } = useSettingsStore();

  const numbers = useMemo(() => displayNumbers(lesson.sentences), [lesson.sentences]);
  const lines = useMemo(
    () => buildKaraoke(lesson.sentences, lesson.audioDuration),
    [lesson.sentences, lesson.audioDuration],
  );
  // FR-15.19：低置信句分两档 —— 还没核对的行号带 `?`，核对过的只剩一个普通行号
  // （但仍然可点，点第二下撤销）。两档都从同一个阈值判定来，确认与否不影响阈值。
  const flagged = useMemo(() => {
    const all = flaggedByConfidence(lesson.sentences);
    return {
      pending: new Set(all.filter((s) => !s.timingChecked).map((s) => s.index)),
      checked: new Set(all.filter((s) => s.timingChecked).map((s) => s.index)),
    };
  }, [lesson.sentences]);
  // FR-19.4：有译文才有这个开关 —— 没贴过译文的课上摆一个永远没反应的按钮，
  // 只会让人以为功能坏了。
  const translated = useMemo(() => hasTranslations(lesson.sentences), [lesson.sentences]);
  const showTranslation = translated && settings.showTranslation;

  const active = expanded ? activeAt(lines, time) : null;
  const activeLine = active?.line ?? null;
  // 这两个数只跟这一课有关，跟播放位置无关 —— 不 memo 的话展开播放时每帧各扫一遍整课。
  const timedLines = useMemo(() => lines.filter((l) => l.range !== null).length, [lines]);
  const wordLines = useMemo(() => lines.filter((l) => l.hasWords).length, [lines]);

  const boxRef = useRef<HTMLOListElement>(null);
  const rows = useRef(new Map<number, HTMLLIElement>());
  const register = useCallback((index: number, el: HTMLLIElement | null) => {
    if (el) rows.current.set(index, el);
    else rows.current.delete(index);
  }, []);

  // 滚到哪儿见 followScroll.ts（普通行停在框高三分之一处；比框高三分之二还高的段落行首贴顶、
  // 念出框外再翻页）。滚的是这个框自己（offsetTop 相对它，因为它是 relative），
  // 不用 scrollIntoView —— 那个会把整页也一起带着跳。
  const scrolled = useRef<number | null>(null);
  const activeToken = active?.token ?? null;
  useEffect(() => {
    if (!follow || paused || activeLine === null) return;
    const lineChanged = scrolled.current !== activeLine;
    scrolled.current = activeLine;
    const box = boxRef.current;
    const row = rows.current.get(activeLine);
    if (!box || !row) return;
    const word = activeToken === null ? null : row.querySelector<HTMLElement>('[data-active]');
    const top = followScrollTarget({
      boxHeight: box.clientHeight,
      scrollTop: box.scrollTop,
      rowTop: row.offsetTop,
      rowHeight: row.offsetHeight,
      word: word ? { top: word.offsetTop, height: word.offsetHeight } : null,
      lineChanged,
    });
    if (top !== null) box.scrollTo({ top, behavior: 'smooth' });
  }, [follow, paused, activeLine, activeToken]);

  // 开始播放（或者播着的时候展开文本）时把整页往上推，让框顶贴着导航下沿 —— 见 pageLiftTarget。
  // 每次开播只推一次：播着的时候人自己滑走了，是他要看别处，不跟他抢。
  const playing = useAudioPlaying();
  const lifted = useRef(false);
  useEffect(() => {
    if (!playing) {
      lifted.current = false;
      return;
    }
    if (!expanded || !follow || lifted.current) return;
    lifted.current = true;
    const box = boxRef.current;
    if (!box) return;
    const nav = document.querySelector('.app-nav')?.getBoundingClientRect();
    const top = pageLiftTarget({
      boxTop: box.getBoundingClientRect().top,
      topInset: nav ? Math.max(0, nav.bottom) : 0,
      scrollY: window.scrollY,
    });
    if (top !== null) window.scrollTo({ top, behavior: 'smooth' });
  }, [playing, expanded, follow]);

  // 展开、或者重新打开跟随时，忘掉「已经滚过哪一行」—— 否则当前行正好等于上次滚到的那行时
  // 会一动不动，用户点了「跟随播放」却看不见任何反应。
  const resume = useRef<ReturnType<typeof setTimeout> | null>(null);
  const restart = useCallback(() => {
    scrolled.current = null;
    if (resume.current) clearTimeout(resume.current);
    resume.current = null;
    setPaused(false);
  }, []);

  // 自己滚了一下：暂停跟随，停手 RESUME_MS 之后再把当前句拉回来。
  const pause = useCallback(() => {
    setPaused(true);
    if (resume.current) clearTimeout(resume.current);
    resume.current = setTimeout(() => {
      resume.current = null;
      scrolled.current = null; // 这几秒里可能还是同一句，不清掉就不会滚回去
      setPaused(false);
    }, RESUME_MS);
  }, []);
  useEffect(() => () => void (resume.current && clearTimeout(resume.current)), []);

  // 「N 句待核对」点下去要滚到的那一行（FR-15.19 的日常入口）。
  const [jump, setJump] = useState<number | null>(null);
  useEffect(() => {
    if (jump === null || !expanded) return;
    setJump(null);
    const box = boxRef.current;
    const row = rows.current.get(jump);
    if (!box || !row) return;
    box.scrollTo({ top: Math.max(0, row.offsetTop - 8), behavior: 'smooth' });
  }, [jump, expanded]);

  const seek = useCallback((to: number) => {
    // 点了词就是要听它，所以直接播。这是一次用户手势，iOS 上也放得出来（§3.2）。
    void audioPlayer.play(to);
  }, []);

  // FR-15.19：「这一句我听过了，起点是对的」。走 patchLesson 而不是 saveLesson，
  // 因为这一页每帧都在重渲染，闭包里的 lesson 随时是上一帧的快照（见 useLessonStore 的注释）。
  const patchLesson = useLessonStore((s) => s.patchLesson);
  const confirm = useCallback(
    (index: number) => {
      void patchLesson(lesson.id, (current) => ({
        ...current,
        sentences: toggleTimingChecked(current.sentences, index),
      }));
    },
    [patchLesson, lesson.id],
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        {/* 盲听 | 看文本（§12.28）。一个分段开关而不是一个「展开」键：两档是平级的两种听法，
            而且当前在哪一档要一眼看得出来。 */}
        <div role="group" aria-label="听法" className="flex shrink-0 overflow-hidden rounded-ctl border border-line-strong">
          {([false, true] as const).map((v) => (
            <button
              key={String(v)}
              type="button"
              aria-pressed={expanded === v}
              onClick={() => {
                if (expanded === v) return;
                restart();
                setExpanded(v);
              }}
              className={`min-h-11 px-3 text-ui ${expanded === v ? 'bg-accent text-accent-ink' : 'text-muted hover:bg-sunken'}`}
            >
              {v ? '看文本' : '盲听'}
            </button>
          ))}
        </div>
        {/*
          §12.26：低置信句不再在课程页头部挂一段三行的黄字，而是这里一个可点的小字。
          点下去展开文本并滚到第一条 —— 「怎么办」只剩一下。
        */}
        {flagged.pending.size > 0 && (
          <Button
            variant="ghost"
            title="对齐置信度偏低的句子。点一下跳到第一条：听着起点对就点行号消掉它"
            onClick={() => {
              const first = Math.min(...flagged.pending);
              restart();
              setExpanded(true);
              setJump(first);
              pause();
            }}
          >
            {flagged.pending.size} 句待核对
          </Button>
        )}
        {expanded ? (
          <>
            <Button
              variant={follow ? 'primary' : 'ghost'}
              onClick={() => {
                restart();
                setFollow((v) => !v);
              }}
            >
              {follow ? '跟随播放' : '不跟随'}
            </Button>
            {translated && (
              <Button
                variant={settings.showTranslation ? 'primary' : 'ghost'}
                onClick={() => void update({ showTranslation: !settings.showTranslation })}
              >
                {settings.showTranslation ? '显示中文' : '不显示中文'}
              </Button>
            )}
            <Hint>点任意一个词从那里开始播。</Hint>
          </>
        ) : (
          showHint && <Hint>先不看文本听一遍。默认盲听不是为了省地方，是为了逼自己先用耳朵。</Hint>
        )}
      </div>

      {!expanded && <BlindView lines={lines} numbers={numbers} />}

      {/*
        措辞刻意不跟头部那行（「这一课还没有时间戳」）一字不差 —— 两处说同一句话正是
        这次改动要消灭的冗余，而且 e2e 的 strict mode 会当场撞上（CI 真红过一次）。
      */}
      {expanded && timedLines === 0 && (
        <Hint tone="warn">
          展开只是一份文本，不会有任何高亮 —— 这一课还没对齐过。去「⋯ → 对齐」里对一次。
        </Hint>
      )}
      {/*
        FR-15.19：这句话必须在这里说，不能只靠行号旁边那个 `?` 的 title ——
        手机上没有 hover，而「点一下行号」是这个界面上唯一不能靠看出来的操作。
      */}
      {expanded && flagged.pending.size > 0 && (
        <Hint tone="warn">
          行号带 ? 的 {flagged.pending.size} 句对齐置信度偏低。听着起点对就点一下行号消掉它，
          点第二下撤销；全部消掉之后课程页头部也不再提。
        </Hint>
      )}
      {expanded && timedLines > 0 && wordLines === 0 && (
        <Hint tone="warn">
          只有句级时间戳，所以只能整句高亮 —— 这一课多半是在词级时间戳搬进标注层之前对齐的。
          在跑得动对齐的设备上重新对齐一次就有了，之后它会跟着同步到别的设备。
        </Hint>
      )}

      {/* 展开时从框顶往下至少一屏高：pageLiftTarget 要把框推到导航下沿，页面不够长时浏览器会把
          滚动夹在底部，框只上去一半（短课、或简介很短的课都会这样）。 */}
      <div className={expanded ? 'min-h-[100dvh] space-y-3' : 'space-y-3'}>
        {expanded && (
          <ol
            ref={boxRef}
            onWheel={pause}
            onTouchMove={pause}
            className="relative max-h-[60vh] space-y-1 overflow-y-auto rounded-box border border-line bg-raised p-3"
          >
            {lines.map((line) => (
              <Line
                key={line.index}
                line={line}
                number={numbers.get(line.index)}
                speaker={lesson.sentences[line.index]?.speaker}
                translation={showTranslation ? lesson.sentences[line.index]?.translation : undefined}
                check={
                  flagged.pending.has(line.index)
                    ? 'pending'
                    : flagged.checked.has(line.index)
                      ? 'checked'
                      : null
                }
                onConfirm={confirm}
                state={line.index === activeLine ? (active!.inside ? 'current' : 'just-read') : 'idle'}
                activeToken={line.index === activeLine ? active!.token : null}
                onSeek={seek}
                register={register}
              />
            ))}
          </ol>
        )}

        {/*
          FR-20：写过笔记的课，在通听页底部留一行可展开的「笔记」—— 读和写在同一处。
          没写过就一个字都不占（§12.26）：主入口在页头的「⋯ → 笔记」里。
        */}
        {lesson.notes?.trim() && <LessonNotes lesson={lesson} />}
      </div>

      <AudioBar
        audio={audio}
        rate={settings.playbackRate}
        onRateChange={(rate) => void update({ playbackRate: rate })}
        loop
        onPrev={() => void audioPlayer.play(prevLineStart(lines, audioPlayer.currentTime))}
        onNext={() => {
          const to = nextLineStart(lines, audioPlayer.currentTime);
          if (to !== null) void audioPlayer.play(to);
        }}
      />
    </div>
  );
}

/**
 * 盲听那一档（§12.28）：第几句 + 句子进度条。只订阅「当前是哪一句」，句子不换不重渲染。
 * 没对齐过的课没有句子边界可画 —— 那时只说一句为什么，不画一条假的进度。
 */
function BlindView({ lines, numbers }: { lines: KaraokeLine[]; numbers: Map<number, number> }) {
  const playable = useMemo(() => lines.filter((l) => l.range && !l.excluded), [lines]);
  const current = useActiveLine(lines);
  if (playable.length === 0) {
    return <Hint>这一课还没对齐过，盲听时没有句子进度可看 —— 去「⋯ → 对齐」对一次。</Hint>;
  }
  const at = current === null ? -1 : playable.findIndex((l) => l.index === current);
  const shown = at >= 0 ? (numbers.get(playable[at].index) ?? at + 1) : null;

  return (
    <section aria-label="盲听进度" className="space-y-4 rounded-box border border-line bg-raised px-4 py-6">
      <p className="text-center">
        <span className="tnum text-word font-semibold text-ink" data-testid="blind-current">
          {shown === null ? '—' : `第 ${shown} 句`}
        </span>
        <span className="tnum mt-1 block text-note text-muted">共 {playable.length} 句</span>
      </p>
      {/* 一格一句。听过的 accent、正在听的 warn、没听的 line-strong；点一格从那句开始播。
          格子很窄，所以热区靠整条的高度（h-11）而不是格子本身的宽度。 */}
      <div className="flex h-11 items-center gap-px">
        {playable.map((line, i) => (
          <button
            key={line.index}
            type="button"
            aria-label={`从第 ${numbers.get(line.index) ?? i + 1} 句开始播`}
            aria-current={i === at ? 'step' : undefined}
            onClick={() => void audioPlayer.play(line.range!.start)}
            className="flex h-full min-h-0 min-w-0 flex-1 items-center px-0"
          >
            <span
              className={`block h-2 w-full rounded-full ${
                i === at ? 'h-3 bg-warn' : i < at ? 'bg-accent' : 'bg-line-strong'
              }`}
            />
          </button>
        ))}
      </div>
    </section>
  );
}

type LineState = 'current' | 'just-read' | 'idle';

const LINE_STATE: Record<LineState, string> = {
  current: 'bg-warn-soft text-ink',
  // 刚读完（落在两句之间的空档）：留一道左边线，别整块亮着 —— 否则看不出高亮已经走过去了
  'just-read': 'border-l-2 border-warn/40 text-ink',
  idle: 'text-muted',
};

/**
 * FR-15.19：行号那一格的三种样子。
 *
 * `pending` 是警示色带 `?`，`checked` 与从未被标出来的句子**长得一模一样**
 * —— §12.3 那条「一切正常就静默」：确认过的句子不该在界面上留下一个勾，
 * 否则消掉 `?` 只是把一种常驻标记换成另一种。可撤销这件事靠热区还在（点第二下），
 * 不靠画出来。
 */
type Check = 'pending' | 'checked' | null;

const Line = memo(function Line({
  line,
  number,
  speaker,
  translation,
  check,
  state,
  activeToken,
  onSeek,
  onConfirm,
  register,
}: {
  line: KaraokeLine;
  number: number | undefined;
  /** FR-1.7：说话人标记，只在一段话的第一句上有 */
  speaker: string | undefined;
  /** FR-19：中文。开关关着时传 undefined —— memo 因此在关着的时候完全不受译文影响。 */
  translation: string | undefined;
  check: Check;
  state: LineState;
  activeToken: number | null;
  onSeek: (to: number) => void;
  onConfirm: (index: number) => void;
  register: (index: number, el: HTMLLIElement | null) => void;
}) {
  // 行号那一格：被阈值标出来过的句子是按钮（点一下确认/撤销），其余是纯文字。
  // 整行改成 flex 两列（行号 / 文本）是为了让那个按钮不进文本的行盒 ——
  // 触屏上 `index.css` 给 button 的 44px 最小热区会撑高它所在的行盒，
  // 而它作为独立的 flex 项只影响整行高度，不会把句子的第一行推下去。
  // `items-baseline` 让 13px 的行号仍然坐在 19px 德语正文的基线上（和改造前一样）。
  const gutter = `w-8 shrink-0 tnum text-note ${check === 'pending' ? 'text-warn' : 'text-faint'}`;

  return (
    <li
      ref={(el) => register(line.index, el)}
      className={`flex items-baseline rounded-ctl px-2 py-1 text-de ${
        line.excluded ? 'text-faint' : LINE_STATE[state]
      }`}
    >
      {check ? (
        <button
          type="button"
          onClick={() => onConfirm(line.index)}
          // display:flex + items-start：触屏上这个按钮有 44px 最小高度，
          // 默认的垂直居中会把它的基线压到句子基线之下，整句跟着往下掉一截。
          className={`${gutter} flex items-start justify-start hover:text-ink`}
          title={
            check === 'pending'
              ? '这一句的对齐置信度明显低于本课水平。听着起点对就点一下，? 消掉'
              : '已确认这一句对齐无误 —— 点一下撤销'
          }
          aria-label={
            check === 'pending' ? `第 ${number} 句：确认对齐无误` : `第 ${number} 句：撤销确认`
          }
        >
          {number ?? '—'}
          {check === 'pending' && '?'}
        </button>
      ) : (
        <span className={gutter}>{number ?? '—'}</span>
      )}
      <div className="min-w-0 flex-1">
        <SpeakerMark speaker={speaker} />
        {line.tokens.map((token, i) =>
          token.time ? (
            // 当前词必须是**反白**（warn 实底 + surface 字），不能是 warn-soft：
            // 词高亮永远发生在当前行上，而当前行的底色正是 warn-soft ——
            // 两者同色时唯一剩下的差别只有 font-medium，也就是一档字重。
            // Windows 上 400/500 一眼可辨，iPhone 上（SF Pro，19px）几乎看不出来，
            // 于是「网页上有高亮、手机上没有」（变更 58）。两个令牌都跟着深色翻转：
            // 浅色是深棕底白字，深色是亮金底黑字，两边都不靠字重说话。
            <span
              key={token.start}
              data-active={i === activeToken ? '' : undefined}
              onClick={() => onSeek(token.time!.start)}
              className={`cursor-pointer rounded-ctl hover:bg-sunken ${
                i === activeToken ? 'bg-warn font-medium text-surface' : ''
              }`}
            >
              {token.text}
            </span>
          ) : (
            // 时间戳追不到的部分（标点、空白、没有句级时间戳的整句）不可点也不高亮。
            // 整句没有时间戳时点句号也没意义 —— 不知道该跳到哪儿。
            <span
              key={token.start}
              onClick={line.range ? () => onSeek(line.range!.start) : undefined}
              className={line.range ? 'cursor-pointer' : undefined}
            >
              {token.text}
            </span>
          ),
        )}
        {/* 中文比德语小一级、颜色更淡：德语是主角，这一行只是垫在下面的拐杖（§12.4）。
            缩进不再靠 pl-6：它已经在行号右边那一列里，自然对齐在编号之后。 */}
        {translation && (
          <span className="mt-0.5 block whitespace-pre-line text-ui text-muted">{translation}</span>
        )}
      </div>
    </li>
  );
});
