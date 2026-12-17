// 界面词汇表（SPEC §12）。
//
// 这里刻意不是「设计系统」，但它比之前那句「不做设计系统，只是别让 className 长串重复」
// 多担一件事：**它是三档状态语言的实现**（§12.3）。在它之前，任何状态都长成一个
// 整宽的彩色横幅加一段解释设计取舍的散文 —— 于是首页在你看到第一课之前先给你三层壳，
// 而黄底红底同时出现时你分不清哪个要求你现在停下来。
//
//   静默    一切正常 → 什么都不画
//   Note    需要知道但不挡路 → 单行、无底色、一个圆点标色
//   Banner  这一页现在做不了 → 有底色，且必须有一句话的标题 + 一个当场能解决的出口
//
// 那个必填的 `title` 是故意的：它逼作者把事情在一行里说完。设计理由留在代码注释
// 和 SPEC 里 —— 界面上只留「怎么办」。

import { useState } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

// §12.30：按钮一律是胶囊。导航（§12.29）先换成了圆角轨道 + 浮起的白片，按钮再留着
// 0.375rem 的小方角，同一屏上就有两套形状在说「这里能点」。
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-accent text-accent-ink shadow-sm hover:opacity-90',
  secondary: 'bg-raised text-ink ring-1 ring-line-strong ring-inset hover:bg-sunken',
  ghost: 'text-muted hover:bg-sunken hover:text-ink',
  danger: 'bg-raised text-danger ring-1 ring-danger ring-inset hover:bg-danger-soft',
};

const PILL = 'inline-flex items-center justify-center gap-1.5 rounded-full transition-colors active:scale-[0.98]';

export function Button({
  variant = 'secondary',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      {...props}
      className={`${PILL} min-h-9 px-4 py-1.5 text-ui disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100 ${VARIANTS[variant]} ${className}`}
    />
  );
}

/**
 * 分段控件（§12.30）：一条 sunken 圆角轨道，选中的那段浮起来成白片。
 * 和桌面导航（§12.29）是同一个样子 —— 「几档里选一档」在这个应用里只有这一种长相。
 * 以前是方角边框 + 实心强调色块，一屏上两三组时整页都是深蓝方块。
 */
export function Segmented<T extends string | number | boolean>({
  label,
  options,
  value,
  onChange,
  disabled = false,
  size = 'md',
  className = '',
}: {
  label: string;
  options: ReadonlyArray<{ value: T; label: ReactNode; title?: string }>;
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  /** sm：播放条上的变速这种「旁边还有别的」；md：一行里它就是主角。 */
  size?: 'sm' | 'md';
  className?: string;
}) {
  const item = size === 'sm' ? 'min-h-8 px-2.5 text-note' : 'min-h-9 px-3.5 text-ui';
  return (
    <div
      role="group"
      aria-label={label}
      className={`inline-flex shrink-0 items-center gap-0.5 rounded-full bg-sunken p-1 ${className}`}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            title={o.title}
            disabled={disabled}
            aria-pressed={on}
            // 点已经在的那一档什么都不发：「盲听 → 盲听」不该让播放从头再来一次。
            onClick={() => !on && onChange(o.value)}
            className={`flex items-center justify-center rounded-full transition-colors disabled:opacity-40 ${item} ${
              on ? 'bg-raised font-semibold text-ink shadow-sm ring-1 ring-line' : 'text-muted hover:text-ink'
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * 开关键：字不变，按下去 / 抬起来（§12.30）。以前是 primary / ghost 两种按钮来回换，
 * 字也跟着换（「跟随播放」↔「不跟随」）—— 读一个按钮要同时判断颜色和措辞，
 * 而「不跟随」读起来像一个动作而不是一个状态。
 */
export function Toggle({
  on,
  onChange,
  children,
  className = '',
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange'> & {
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      {...props}
      aria-pressed={on}
      onClick={() => onChange(!on)}
      className={`${PILL} min-h-9 px-3.5 text-ui disabled:opacity-40 ${
        on ? 'bg-accent-soft font-medium text-accent ring-1 ring-accent/30 ring-inset' : 'text-muted ring-1 ring-line ring-inset hover:text-ink'
      } ${className}`}
    >
      <span
        aria-hidden
        className={`size-1.5 rounded-full transition-colors ${on ? 'bg-accent' : 'bg-line-strong'}`}
      />
      {children}
    </button>
  );
}

/** 只有图标的圆按钮。`label` 必填 —— 它就是这个按钮的名字（读屏、测试都靠它）。 */
export function IconButton({
  label,
  size = 'md',
  tone = 'ghost',
  className = '',
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  size?: 'md' | 'lg';
  tone?: 'ghost' | 'primary';
}) {
  const sizes = { md: 'size-11', lg: 'size-12' };
  const tones = {
    ghost: 'text-ink hover:bg-sunken',
    primary: 'bg-accent text-accent-ink shadow-md hover:opacity-90',
  };
  return (
    <button
      type="button"
      aria-label={label}
      title={props.title ?? label}
      {...props}
      className={`${PILL} shrink-0 disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100 ${sizes[size]} ${tones[tone]} ${className}`}
    >
      {children}
    </button>
  );
}

/** 输入类控件的统一外观。散落各页的 `rounded border border-neutral-300 …` 全换成它。 */
export const field =
  'rounded-ctl border border-line-strong bg-raised text-ui text-ink placeholder:text-faint focus:border-accent focus:outline-none';

/** 区块容器。圆角只有两档，容器一律 box（§12.5）。 */
export function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="space-y-3 rounded-box border border-line bg-raised p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-semibold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** 没有标题的容器：复习卡面、跟读当前句这类「内容自己就是标题」的地方。 */
export function Card({ className = '', children }: { className?: string; children: ReactNode }) {
  return <div className={`rounded-box border border-line bg-raised ${className}`}>{children}</div>;
}

/** 说明文字。13px + muted，是排版四级里最低的一级（§12.4）。 */
export function Hint({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'warn' | 'danger' | 'ok' }) {
  const tones = {
    neutral: 'text-muted',
    warn: 'text-warn',
    danger: 'text-danger',
    ok: 'text-ok',
  };
  return <p className={`text-note ${tones[tone]}`}>{children}</p>;
}

const DOT_TONES = {
  neutral: 'bg-faint',
  accent: 'bg-accent',
  ok: 'bg-ok',
  warn: 'bg-warn',
  danger: 'bg-danger',
} as const;

export type NoteTone = keyof typeof DOT_TONES;

/**
 * 「一行」那一档：需要知道，但不该挡路。
 *
 * 无底色、无边框，只有一个 6px 的圆点带颜色。它替掉了以前大量 `Banner tone="info"`——
 * 那些横幅说的都是「顺便告诉你一声」，却长得和「你现在过不去」一模一样。
 */
export function Note({
  tone = 'neutral',
  action,
  children,
}: {
  tone?: NoteTone;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-2 text-note text-muted">
      <span className={`mt-[0.45em] size-1.5 shrink-0 rounded-full ${DOT_TONES[tone]}`} />
      {/* action 跟在文字后面而不是推到最右：一行短提示配一个贴着屏幕边缘的链接，
          两者看起来是不相干的两样东西。 */}
      <div className="min-w-0 flex-1">
        {children}
        {action && <span className="ml-2 inline-flex items-center gap-2">{action}</span>}
      </div>
    </div>
  );
}

/**
 * 「拦路」那一档：这一页现在做不了。有底色，`title` 必填，`action` 强烈建议给。
 *
 * 只有 warn / danger / ok 三种色 —— info 那一种被删了，因为「顺便说一声」属于 Note。
 */
export function Banner({
  tone,
  title,
  action,
  children,
}: {
  tone: 'warn' | 'danger' | 'ok';
  title: string;
  action?: ReactNode;
  children?: ReactNode;
}) {
  const tones = {
    warn: 'border-warn/40 bg-warn-soft text-warn',
    danger: 'border-danger/40 bg-danger-soft text-danger',
    ok: 'border-ok/40 bg-ok-soft text-ok',
  };
  return (
    <div className={`space-y-2 rounded-box border px-4 py-3 text-ui ${tones[tone]}`}>
      <p className="font-semibold">{title}</p>
      {children && <div className="space-y-1 text-ink/85">{children}</div>}
      {action && <div className="flex flex-wrap items-center gap-2 pt-1">{action}</div>}
    </div>
  );
}

/** 小标签。替掉散落各处的 `rounded bg-amber-100 px-2 py-0.5 text-xs`。 */
export function Chip({
  tone = 'neutral',
  title,
  children,
}: {
  tone?: 'neutral' | 'accent' | 'ok' | 'warn' | 'danger';
  title?: string;
  children: ReactNode;
}) {
  const tones = {
    neutral: 'bg-sunken text-muted',
    accent: 'bg-accent-soft text-accent',
    ok: 'bg-ok-soft text-ok',
    warn: 'bg-warn-soft text-warn',
    danger: 'bg-danger-soft text-danger',
  };
  return (
    <span title={title} className={`shrink-0 rounded-full px-2 py-0.5 text-note ${tones[tone]}`}>
      {children}
    </span>
  );
}

/**
 * 折叠块。诊断信息、许可署名、参数解释这类「要在，但不该占主路径」的东西放进来。
 *
 * 用原生 `<details>`：键盘可达、无 JS 状态、打印时能全部展开。
 */
export function Disclosure({
  summary,
  defaultOpen = false,
  children,
}: {
  summary: string;
  /** 有内容时默认展开（FR-20 的笔记）—— 折叠块用来收纳，不是用来藏东西。 */
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  // 展开状态放进 state 并由 onToggle 回写：`open` 这个 prop 是受控的，
  // 而这个组件会出现在**每帧重渲染**的页面上（通听播放时走 rAF）——
  // 直接把 defaultOpen 钉在 open 上，用户折叠之后下一帧就会被强行弹开。
  const [open, setOpen] = useState(defaultOpen);
  return (
    <details className="group" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer list-none text-note text-muted hover:text-ink">
        <span className="inline-block w-3 transition-transform group-open:rotate-90">›</span> {summary}
      </summary>
      <div className="mt-2 space-y-2">{children}</div>
    </details>
  );
}

/**
 * 文件选择器。原生 `<input type="file">` 渲染出来是一句英文（「Choose File / No file
 * chosen」）加一个和这套令牌毫无关系的灰框，而它出现的位置恰好是「素材未下载」那条
 * 拦路横幅里唯一的出口。这里把真正的 input 藏起来，label 当按钮用 —— 点 label 会
 * 触发它关联的 input，不需要 JS。
 */
export function FilePicker({
  accept,
  children,
  onPick,
  onPickMany,
  directory = false,
}: {
  accept: string;
  children: ReactNode;
  onPick?: (file: File | undefined) => void;
  /** 给了它就是多选（FR-1.8：教材一个 Aufgabe 跨好几轨）。 */
  onPickMany?: (files: File[]) => void;
  /** 选整个文件夹（连同子文件夹）。浏览器此时不看 accept，调用方自己筛；配 onPickMany 用。 */
  directory?: boolean;
}) {
  return (
    <label
      className={`${PILL} min-h-9 cursor-pointer px-4 py-1.5 text-ui ${VARIANTS.secondary}`}
    >
      {children}
      <input
        type="file"
        accept={accept}
        multiple={Boolean(onPickMany)}
        {...(directory ? ({ webkitdirectory: '' } as Record<string, string>) : {})}
        className="sr-only"
        onChange={(e) => {
          if (onPickMany) onPickMany([...(e.target.files ?? [])]);
          else onPick?.(e.target.files?.[0]);
          // 清空之后选同一个文件还能再触发一次 change
          e.target.value = '';
        }}
      />
    </label>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-box border border-dashed border-line-strong p-8 text-center text-ui text-muted">
      {children}
    </div>
  );
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** 秒 → `m:ss.s`，标注界面要看得见十分之一秒（FR-4.5 的 ±0.1s 微调）。 */
export function formatTime(seconds: number | undefined, decimals = 1): string {
  if (seconds === undefined || !Number.isFinite(seconds)) return '—';
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  // 秒数补到两位整数：`0:18.4`，不是 `0:018.4`。小数点和小数位各自额外占位。
  const width = decimals > 0 ? 3 + decimals : 2;
  return `${m}:${s.toFixed(decimals).padStart(width, '0')}`;
}
