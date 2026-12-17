// 底部播放条。所有 tab 共用，操作的都是那个单例 <audio>（§3.2）。
//
// §3.3 R3：无音频时按钮是禁用态 + 写清原因，绝不出现「点了没声音」的死角。
//
// 它是底部单浮层契约里的**基座**（SPEC §12.2）：`fixed` 而不再是 `sticky`，
// 并把实测高度报进 bottomLayer —— 对齐进度条据此上移，页面内容据此留白。
// sticky 那个版本的问题不只是被对齐条盖住：它的高度谁也不知道，所以页面底部的
// 留白只能靠容器上写死的 `pb-24` 去猜，而跟读那一排额外按钮一挂上就猜错了。

import { useState } from 'react';
import { audioPlayer } from '@/audio/player';
import { useAudioPlaying, useAudioTime, type LessonAudioState } from '@/audio/useLessonAudio';
import { useBottomLayer, useHasTabBar } from './bottomLayer';
import { IconButton, Segmented, formatTime } from './ui';
import { LoopIcon, PauseIcon, PlayIcon, SkipIcon } from './controlIcons';
import { LOOP_LABELS, nextLoopMode, useLoopMode } from '@/pages/lesson/loop';

export const PLAYBACK_RATES = [0.7, 0.85, 1.0, 1.2] as const;

interface Props {
  audio: LessonAudioState;
  rate: number;
  onRateChange: (rate: number) => void;
  /** 额外的控制按钮（如跟读的「重播本句」） */
  children?: React.ReactNode;
  /** 显示循环档位键（FR-5.7，只有通听有：跟读是一句一句的，没有「放完」） */
  loop?: boolean;
  /** 播放键两边的「上一句 / 下一句」（§12.28 通听）。不给就不画。 */
  onPrev?: () => void;
  onNext?: () => void;
}

export function AudioBar({ audio, rate, onRateChange, children, loop = false, onPrev, onNext }: Props) {
  // 时间码和进度条的最小可见单位是 0.1 秒，所以这里只要 10Hz —— 按帧订阅的话，
  // 这一条（以及它底下那次 useBottomLayer 的实测）每秒要跑 60 遍（变更 93）。
  const time = useAudioTime({ quantizeMs: 100 });
  const playing = useAudioPlaying();
  const [el, setEl] = useState<HTMLElement | null>(null);
  useBottomLayer('audio', el);
  const tabbarBelow = useHasTabBar();

  const disabled = audio.status !== 'ready';
  const duration = audio.duration || audioPlayer.duration;

  const reason =
    audio.status === 'missing'
      ? '本机没有这一课的音频（素材未下载）'
      : audio.status === 'error'
        ? audio.error ?? '音频加载失败'
        : audio.status === 'loading'
          ? '音频加载中…'
          : undefined;

  return (
    <div
      ref={setEl}
      role="region"
      aria-label="播放条"
      // 坐在标签栏之上（§12.28：通听是一个标签页，两层叠放）。标签栏不在场时 --tabbar-h 是 0，
      // 这时才需要它自己让开安全区。
      className={`fixed inset-x-0 z-30 border-t border-line bg-raised/95 backdrop-blur ${tabbarBelow ? '' : 'app-bottom-safe'}`}
      style={{ bottom: 'var(--tabbar-h, 0px)' }}
    >
      <div className="mx-auto max-w-4xl space-y-1.5 px-4 pt-2 pb-2">
        {/* 进度条自己占一整行，时间码分坐两端（§12.30）。以前它和播放键、时间码、四个变速键
            挤在一行里，375px 宽的手机上最右边那个 1.2× 直接被切掉。 */}
        <div className="flex items-center gap-3">
          <span className="tnum min-w-12 shrink-0 text-note text-muted">{formatTime(time)}</span>
          <input
            type="range"
            aria-label="进度"
            className="seek min-w-0 flex-1"
            min={0}
            max={Math.max(duration, 0.1)}
            step={0.1}
            value={Math.min(time, duration)}
            disabled={disabled}
            // 已放过的那一段用强调色填上：原生 range 在 WebKit 上没有这一段，只能自己画。
            style={{ '--seek': `${duration > 0 ? (Math.min(time, duration) / duration) * 100 : 0}%` } as React.CSSProperties}
            onChange={(e) => audioPlayer.seek(Number(e.target.value))}
          />
          <span className="tnum min-w-12 shrink-0 text-right text-note text-muted">{formatTime(duration, 0)}</span>
        </div>

        {/* 三段：左边循环，中间「上一句 · 播放 · 下一句」，右边变速。左右两段等宽，
            播放键才真的在正中间 —— 拇指不用找。窄屏放不下就折行：固定定位的条溢出不会撑出
            横向滚动条，只会把右边的变速直接切掉，所以 e2e 量的是条里每个按钮的右边沿。 */}
        <div className="flex flex-wrap items-center gap-y-1">
          <div className="flex flex-1 basis-0 items-center">{loop && <LoopButton />}</div>
          <div className="flex shrink-0 items-center gap-1">
            {onPrev && (
              <IconButton label="上一句" disabled={disabled} onClick={onPrev}>
                <SkipIcon className="size-6" back />
              </IconButton>
            )}
            <IconButton
              label={playing ? '暂停' : '播放'}
              title={reason ?? (playing ? '暂停' : '播放')}
              tone="primary"
              size="lg"
              disabled={disabled}
              onClick={() => (playing ? audioPlayer.pause() : void audioPlayer.play())}
            >
              {playing ? <PauseIcon className="size-6" /> : <PlayIcon className="size-6" />}
            </IconButton>
            {onNext && (
              <IconButton label="下一句" disabled={disabled} onClick={onNext}>
                <SkipIcon className="size-6" />
              </IconButton>
            )}
          </div>
          <div className="flex flex-1 basis-0 justify-end">
            {/* 手机一行放不下「循环 · 三颗键 · 四档变速」：窄屏换成一颗轮换键，宽屏才摊开成分段。 */}
            <div className="hidden sm:block">
              <RateSwitch rate={rate} disabled={disabled} onChange={onRateChange} />
            </div>
            <RateCycle rate={rate} disabled={disabled} onChange={onRateChange} className="sm:hidden" />
          </div>
        </div>

        {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
        {reason && <p className="text-note text-warn">{reason}</p>}
      </div>
    </div>
  );
}

/**
 * 循环档位：一个键轮换三档（不循环 → 本课循环 → 顺播本组）。
 * 不循环时只是一个灰图标；开着的时候坐进浅色胶囊、旁边写上是哪一档 —— 「现在会不会接着放」
 * 是放下手机之前要一眼确认的事，不能只靠图标里那个小小的「1」。
 */
function LoopButton() {
  const [mode, setMode] = useLoopMode();
  const on = mode !== 'off';
  return (
    <button
      type="button"
      aria-label={`循环：${LOOP_LABELS[mode]}`}
      title="点一下换一档"
      onClick={() => setMode(nextLoopMode(mode))}
      className={`flex min-h-11 shrink-0 items-center gap-1 rounded-full text-note transition-colors ${
        on ? 'bg-accent-soft pr-3 pl-2.5 font-medium text-accent' : 'w-11 justify-center text-muted hover:bg-sunken hover:text-ink'
      }`}
    >
      <LoopIcon mode={mode} className="size-5" />
      {on && <span aria-hidden>{mode === 'lesson' ? '本课' : '本组'}</span>}
    </button>
  );
}

/** 变速。跟读页也用同一套外观，所以单独导出 —— 以前那里是复制了一份。 */
const rateLabel = (r: number) => `${r.toFixed(2).replace(/0$/, '')}×`;

/** 窄屏的变速：一颗键写着当前倍速，点一下换下一档（到头回到最慢）。 */
function RateCycle({
  rate,
  disabled,
  className = '',
  onChange,
}: {
  rate: number;
  disabled: boolean;
  className?: string;
  onChange: (rate: number) => void;
}) {
  const i = PLAYBACK_RATES.findIndex((r) => r === rate);
  const next = PLAYBACK_RATES[(i + 1) % PLAYBACK_RATES.length];
  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={`变速：${rateLabel(rate)}`}
      title="点一下换一档"
      onClick={() => {
        audioPlayer.setRate(next);
        onChange(next);
      }}
      className={`tnum min-h-11 min-w-14 rounded-full bg-sunken px-3 text-ui font-semibold text-ink transition-colors hover:bg-line disabled:opacity-40 ${className}`}
    >
      {rateLabel(rate)}
    </button>
  );
}

export function RateSwitch({
  rate,
  disabled = false,
  className = '',
  onChange,
}: {
  rate: number;
  disabled?: boolean;
  className?: string;
  onChange: (rate: number) => void;
}) {
  return (
    <Segmented<number>
      label="变速"
      size="sm"
      className={className}
      disabled={disabled}
      value={rate}
      options={PLAYBACK_RATES.map((r) => ({ value: r, label: <span className="tnum">{rateLabel(r)}</span> }))}
      // FR-6.3：切换即时生效，不重启当前句 —— 所以只改 playbackRate，不碰 currentTime。
      onChange={(r) => {
        audioPlayer.setRate(r);
        onChange(r);
      }}
    />
  );
}
