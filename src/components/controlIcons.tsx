// 控件上的小图标（§12.30）。手写 SVG，与导航图标（navIcons.tsx，§12.29）同一套笔法：
// 1.7 的圆头线稿，需要分量的地方垫一层 `icon-duo` 半透明底。
//
// 播放 / 暂停是例外：它们坐在实心的强调色圆里，线稿在那里太细，所以是实心的。
// emoji（⏮ ⏯ ⋯ ×）不用：iOS 上是彩色的，粗细也跟这套字体对不上。

const STROKE = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.7,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

type P = { className?: string };

/** 实心、圆角的三角。几何中心往右偏一点：三角形的视觉重心在左边，不偏的话看着像没放正。 */
export function PlayIcon({ className }: P) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path
        fill="currentColor"
        d="M8.2 5.4c0-.9 1-1.5 1.8-1l9.4 5.9a1.6 1.6 0 0 1 0 2.8L10 19c-.8.5-1.8 0-1.8-1z"
      />
    </svg>
  );
}

export function PauseIcon({ className }: P) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <rect x="6.6" y="5" width="3.8" height="14" rx="1.4" fill="currentColor" />
      <rect x="13.6" y="5" width="3.8" height="14" rx="1.4" fill="currentColor" />
    </svg>
  );
}

/** 跳句：一根竖线 + 一个三角。`back` 镜像成「上一句」。 */
export function SkipIcon({ className, back = false }: P & { back?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className={className} style={back ? { transform: 'scaleX(-1)' } : undefined} aria-hidden>
      <path className="icon-duo" fill="currentColor" d="M5.5 6.2v11.6l9.3-5.8z" />
      <path {...STROKE} d="M5.5 6.2v11.6l9.3-5.8z" />
      <path {...STROKE} d="M18.5 5.8v12.4" />
    </svg>
  );
}

/**
 * 循环：两段首尾相接的弧，各带一个箭头。`one` 时中间坐一个「1」（本课循环），
 * 否则是一条短横线堆（顺播本组：一组课，一课接一课）。off 时也画同一个图，只是灰。
 */
export function LoopIcon({ className, mode }: P & { mode: 'off' | 'lesson' | 'group' }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path {...STROKE} d="M4.5 11V9.8A3.3 3.3 0 0 1 7.8 6.5h11" />
      <path {...STROKE} d="M16 3.8l2.8 2.7L16 9.2" />
      <path {...STROKE} d="M19.5 13v1.2a3.3 3.3 0 0 1-3.3 3.3h-11" />
      <path {...STROKE} d="M8 20.2l-2.8-2.7L8 14.8" />
      {mode === 'lesson' && (
        <path {...STROKE} strokeWidth={1.5} d="M11 10.9l1.3-.9v4.2" />
      )}
      {mode === 'group' && (
        <path {...STROKE} strokeWidth={1.4} className="icon-faint" d="M9.6 10.6h4.8M9.6 13.4h4.8" />
      )}
    </svg>
  );
}

export function ChevronDownIcon({ className }: P) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path {...STROKE} strokeWidth={2} d="M7 10l5 5 5-5" />
    </svg>
  );
}

export function ChevronLeftIcon({ className }: P) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path {...STROKE} strokeWidth={2} d="M14.5 6.5L9 12l5.5 5.5" />
    </svg>
  );
}

/** 设置入口行尾那个 ›。比字符「›」稳：字符的粗细和基线跟着字体走，iPhone 上会偏。 */
export function ChevronRightIcon({ className }: P) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path {...STROKE} strokeWidth={2} d="M9.5 6.5L15 12l-5.5 5.5" />
    </svg>
  );
}

/** 一本摊开的书。顶栏课名前那一下：告诉人「这是一课，点它能换」。 */
export function BookIcon({ className }: P) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path className="icon-duo" fill="currentColor" d="M12 7.2C10.2 5.7 7.6 5 4.5 5.2v12.3c3.1-.2 5.7.5 7.5 2 1.8-1.5 4.4-2.2 7.5-2V5.2c-3.1-.2-5.7.5-7.5 2z" />
      <path {...STROKE} d="M12 7.2C10.2 5.7 7.6 5 4.5 5.2v12.3c3.1-.2 5.7.5 7.5 2 1.8-1.5 4.4-2.2 7.5-2V5.2c-3.1-.2-5.7.5-7.5 2z" />
      <path {...STROKE} d="M12 7.2v12.3" />
    </svg>
  );
}

export function MoreIcon({ className }: P) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <circle cx="6" cy="12" r="1.6" fill="currentColor" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" />
      <circle cx="18" cy="12" r="1.6" fill="currentColor" />
    </svg>
  );
}

export function CloseIcon({ className }: P) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path {...STROKE} strokeWidth={2} d="M7 7l10 10M17 7L7 17" />
    </svg>
  );
}

/** 重播：一段带箭头的弧，绕回起点。 */
export function ReplayIcon({ className }: P) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path {...STROKE} d="M5.2 12a6.8 6.8 0 1 0 2-4.8" />
      <path {...STROKE} d="M6.6 3.8v3.6h3.6" />
      <path className="icon-duo" fill="currentColor" d="M10.4 9.4v5.2l4.2-2.6z" />
      <path {...STROKE} strokeWidth={1.4} d="M10.4 9.4v5.2l4.2-2.6z" />
    </svg>
  );
}

/** 标困难：一面小旗。 */
export function FlagIcon({ className, filled = false }: P & { filled?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path
        className={filled ? undefined : 'icon-duo'}
        fill="currentColor"
        d="M6 4.8c3.5-1.6 5.6 1.7 9.2.4l2.6-.9v8.4l-2.6.9c-3.6 1.3-5.7-2-9.2-.4z"
      />
      <path {...STROKE} d="M6 4.8c3.5-1.6 5.6 1.7 9.2.4l2.6-.9v8.4l-2.6.9c-3.6 1.3-5.7-2-9.2-.4" />
      <path {...STROKE} d="M6 4.8V20" />
    </svg>
  );
}

/** 放大镜。查词框里那一下。 */
export function SearchIcon({ className }: P) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <circle className="icon-duo" cx="10.5" cy="10.5" r="6" fill="currentColor" />
      <circle {...STROKE} cx="10.5" cy="10.5" r="6" />
      <path {...STROKE} strokeWidth={2} d="M15 15l4.5 4.5" />
    </svg>
  );
}
