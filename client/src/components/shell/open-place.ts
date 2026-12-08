/**
 * 「打开」的面板放哪（docs/adr-022-打开中介与对话联动.md §5）。纯函数，外壳照着结果去动 dockview。
 * 要的是「对话在左、要看的东西在右」：不新开窗口、不盖住对话、主人摆好的版面能不动就不动。
 */

export interface PlacedPanel {
  id: string;
  /** 所在的 dockview 组 */
  group: string;
  /** 是不是「旁边看东西」的面板（插件面板）：有它的组算现成的工作台 */
  side: boolean;
}

export type Placement =
  /** 已经开着、也没和对话挤在一组：切过去就行 */
  | { kind: "activate" }
  /** 已经开着，但和对话叠在同一组（切过去会盖住对话）：挪到现成的工作台组里，没有就挪到对话右边另起一组 */
  | { kind: "move"; into?: string; reference: string }
  /** 没开：进现成的工作台组，和里面的面板叠成页签 */
  | { kind: "within"; reference: string }
  /** 没开、也没有工作台组：在对话右边另起一组 */
  | { kind: "right"; reference: string }
  /** 没开、也没有对话可挨着：照菜单点开面板的老办法 */
  | { kind: "default" };

/**
 * target 要打开的面板；reference 发起的对话面板（没有就是 undefined）。
 * 现成的工作台组：不是对话所在的那一组、里面有「旁边看东西」的面板，取版面里的第一个。
 */
export function placeOpen(panels: readonly PlacedPanel[], target: string, reference: string | undefined): Placement {
  const ref = reference === undefined ? undefined : panels.find((p) => p.id === reference);
  const existing = panels.find((p) => p.id === target);
  const side = panels.find((p) => p.side && p.id !== target && p.group !== ref?.group);
  if (existing) {
    if (!ref || existing.group !== ref.group) return { kind: "activate" };
    return { kind: "move", reference: ref.id, ...(side ? { into: side.id } : {}) };
  }
  if (side) return { kind: "within", reference: side.id };
  if (ref) return { kind: "right", reference: ref.id };
  return { kind: "default" };
}

/** 对话保底 380、工作台保底 340、默认占 42%（设计稿 A）：对话那一组太窄、分不出两边时给 undefined，叠成页签 */
export const SIDE_MIN = 340;
export const CHAT_MIN = 380;
export function sideWidth(referenceWidth: number): number | undefined {
  if (!(referenceWidth >= SIDE_MIN + CHAT_MIN)) return undefined;
  return Math.min(referenceWidth - CHAT_MIN, Math.max(SIDE_MIN, Math.round(referenceWidth * 0.42)));
}
