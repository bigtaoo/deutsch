/* ── 导航图标（§12.29） ──
   纯手写路径，不引图标库。24×24、`currentColor`、圆头圆角线，外加一层半透明的「duo」填充：
   线稿负责形状，duo 负责「这一块是实的」—— 于是选中时只需把 duo 加深（index.css 里
   `[aria-current='page'] .icon-duo`），不用画第二套实心图标，深色模式也不需要第二份。

   「灵动」靠打破对称，不靠加元素（他对图标的一贯偏好）：
   麦克风只在右边出声、两道声波一实一虚；单词是一前一后两张卡，各歪一个方向。 */

const STROKE = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.7,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

type IconProps = { className: string };

export function HeadphonesIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" {...STROKE} className={className} aria-hidden>
      <rect className="icon-duo" x="3" y="13" width="4.5" height="7.5" rx="2.25" fill="currentColor" stroke="none" />
      <rect className="icon-duo" x="16.5" y="13" width="4.5" height="7.5" rx="2.25" fill="currentColor" stroke="none" />
      <path d="M4.25 15.5V12a7.75 7.75 0 0 1 15.5 0v3.5" />
      <rect x="3" y="13" width="4.5" height="7.5" rx="2.25" />
      <rect x="16.5" y="13" width="4.5" height="7.5" rx="2.25" />
    </svg>
  );
}

export function MicIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" {...STROKE} className={className} aria-hidden>
      <rect className="icon-duo" x="5.5" y="2.75" width="6.5" height="11" rx="3.25" fill="currentColor" stroke="none" />
      <rect x="5.5" y="2.75" width="6.5" height="11" rx="3.25" />
      <path d="M2.9 10.75a5.85 5.85 0 0 0 11.7 0M8.75 16.6v3.9M6 20.5h5.5" />
      <path d="M16.6 6.4q1.5 2.35 0 4.7" />
      <path className="icon-faint" d="M19.4 4.2q3 4.55 0 9.1" />
    </svg>
  );
}

export function CardsIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" {...STROKE} className={className} aria-hidden>
      <rect x="3.2" y="5.2" width="11.5" height="15" rx="2.5" transform="rotate(-11 9 12.7)" />
      <g transform="rotate(7 15 12)">
        {/* 前面那张先铺一层底色，把后面那张的线盖住；底色取 raised —— 两条导航的底都是它。 */}
        <rect className="icon-card" x="9.25" y="4" width="11.5" height="15" rx="2.5" stroke="none" />
        <rect className="icon-duo" x="9.25" y="4" width="11.5" height="15" rx="2.5" fill="currentColor" stroke="none" />
        <rect x="9.25" y="4" width="11.5" height="15" rx="2.5" />
        <path d="M12.5 9.5h5M12.5 13h3" />
      </g>
    </svg>
  );
}

/** 八齿齿轮。路径是脚本按极坐标算的（外径 9.2、齿根 7），手写的齿不会均匀。 */
const GEAR =
  'M18.69 9.93L21 10.08V13.92L18.69 14.07L18.19 15.27L19.72 17.01L17.01 19.72L15.27 18.19L14.07 18.69L13.92 21H10.08L9.93 18.69L8.73 18.19L6.99 19.72L4.28 17.01L5.81 15.27L5.31 14.07L3 13.92V10.08L5.31 9.93L5.81 8.73L4.28 6.99L6.99 4.28L8.73 5.81L9.93 5.31L10.08 3H13.92L14.07 5.31L15.27 5.81L17.01 4.28L19.72 6.99L18.19 8.73Z';

export function GearIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" {...STROKE} className={className} aria-hidden>
      <path className="icon-duo" d={GEAR} fill="currentColor" stroke="none" />
      <path d={GEAR} />
      <circle cx="12" cy="12" r="2.9" />
    </svg>
  );
}
