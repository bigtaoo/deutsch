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
import { Button, formatTime } from './ui';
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
      <div className="mx-auto max-w-4xl space-y-2 px-4 py-2">
        {/* 进度条自己占一整行。以前它和播放键、时间码、四个变速键挤在一行里，
            375px 宽的手机上最右边那个 1.2× 直接被切掉 —— 而这一整条的存在理由
            就是「手机上够得着」。占一行同时把拖拽目标变宽了。 */}
        <input
          type="range"
          aria-label="进度"
          className="block w-full accent-accent"
          min={0}
          max={Math.max(duration, 0.1)}
          step={0.1}
          value={Math.min(time, duration)}
          disabled={disabled}
          onChange={(e) => audioPlayer.seek(Number(e.target.value))}
        />

        {/* 窄屏放不下一行（上一句·播放·下一句·循环·时间·变速）就折到第二行：固定定位的条溢出不会撑出横向滚动条，
            只会把右边的变速直接切掉，所以 e2e 量的是条里每个按钮的右边沿。 */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {onPrev && (
            <Button variant="ghost" disabled={disabled} aria-label="上一句" className="px-2" onClick={onPrev}>
              <SkipIcon className="size-5" back />
            </Button>
          )}
          <Button
            variant="primary"
            disabled={disabled}
            title={reason}
            className="min-w-16"
            onClick={() => (playing ? audioPlayer.pause() : void audioPlayer.play())}
          >
            {playing ? '暂停' : '播放'}
          </Button>
          {onNext && (
            <Button variant="ghost" disabled={disabled} aria-label="下一句" className="px-2" onClick={onNext}>
              <SkipIcon className="size-5" />
            </Button>
          )}

          {loop && <LoopButton />}

          <span className="tnum shrink-0 text-note text-muted">
            {formatTime(time)} / {formatTime(duration, 0)}
          </span>

          <RateSwitch className="ml-auto" rate={rate} disabled={disabled} onChange={onRateChange} />
        </div>

        {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
        {reason && <p className="text-note text-warn">{reason}</p>}
      </div>
    </div>
  );
}

/** 跳句图标：一根竖线 + 一个三角。手写 SVG（§12.7），emoji 的 ⏮ 在 iOS 上是彩色的。 */
function SkipIcon({ className, back = false }: { className: string; back?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
      strokeLinecap="round"
      className={className}
      style={back ? { transform: 'scaleX(-1)' } : undefined}
      aria-hidden
    >
      <path d="M6 5.5v13l10-6.5z" />
      <path d="M18.5 5.5v13" />
    </svg>
  );
}

/** 循环档位：一个键轮换三档（不循环 → 本课循环 → 顺播本组）。 */
function LoopButton() {
  const [mode, setMode] = useLoopMode();
  return (
    <button
      type="button"
      aria-label={`循环：${LOOP_LABELS[mode]}`}
      title="点一下换一档"
      onClick={() => setMode(nextLoopMode(mode))}
      className={`min-h-11 shrink-0 rounded-ctl border px-2 text-note ${
        mode === 'off' ? 'border-line text-muted' : 'border-accent bg-accent-soft text-accent'
      }`}
    >
      {LOOP_LABELS[mode]}
    </button>
  );
}

/** 变速。跟读页也用同一套外观，所以单独导出 —— 以前那里是复制了一份。 */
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
    <div className={`flex shrink-0 overflow-hidden rounded-ctl border border-line-strong ${className}`}>
      {PLAYBACK_RATES.map((r) => (
        <button
          key={r}
          disabled={disabled}
          // FR-6.3：切换即时生效，不重启当前句 —— 所以只改 playbackRate，不碰 currentTime。
          onClick={() => {
            audioPlayer.setRate(r);
            onChange(r);
          }}
          className={`tnum px-2 text-note disabled:opacity-40 ${
            r === rate ? 'bg-accent text-accent-ink' : 'bg-raised text-muted hover:bg-sunken'
          }`}
        >
          {r.toFixed(2).replace(/0$/, '')}×
        </button>
      ))}
    </div>
  );
}
