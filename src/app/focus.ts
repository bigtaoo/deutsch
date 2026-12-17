// 专注模式（SPEC §12.28 第 6 条）：跟读进行中、背词中，底部标签栏让位。
//
// 「跟读进行中」只有 ShadowingTab 自己知道（状态机在它手里），而标签栏与顶栏在 App 外壳里。
// 这里是两边之间的一根线：跟读页开练时报上来「我在专注，要停就调这个」，停下来撤回。
// 顶栏据此把课名换成「× 停下」—— 标签栏收起之后，那是离开专注的唯一一个大按钮。

import { useSyncExternalStore } from 'react';

export interface Focus {
  /** 顶栏「停下」键调它。 */
  stop: () => void;
}

let current: Focus | null = null;
const listeners = new Set<() => void>();

export function setFocus(focus: Focus | null): void {
  if (current === focus) return;
  current = focus;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useFocus(): Focus | null {
  return useSyncExternalStore(subscribe, () => current, () => null);
}
