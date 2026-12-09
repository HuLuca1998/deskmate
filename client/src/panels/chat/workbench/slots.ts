import type { Dock, WorkbenchSlot } from "../../../../../server/src/contract/workbench.ts";

/**
 * 工作台里的视图停在哪、开在哪（docs/adr-023-会话工作台.md §3.4）。纯函数，workbench.tsx 照着结果去动 dockview。
 * 关掉时记「在对话的哪一边、多大」，重开回原处：那一边已经有视图就叠进去，没有就另起一组。
 */

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** 对话的保底：再小就不开新的一边（开了对话没法用） */
export const CHAT_MIN = { width: 380, height: 220 };
/** 视图自己的保底 */
export const VIEW_MIN = { width: 200, height: 140 };
/** 没记过位置时的大小：左边是定宽的树，右边、下面按对话的比例 */
const DEFAULT = { left: 240, right: 0.42, bottom: 0.32 };
/** 相邻两组之间有 1 像素的缝，比位置时让一点 */
const GAP = 2;

/** 这一组在对话的哪一边：整个在左边算左，整个在右边算右，其余（下面、上面）都算下 */
export function dockOf(view: Box, chat: Box): Dock {
  if (view.left + view.width <= chat.left + GAP) return "left";
  if (view.left >= chat.left + chat.width - GAP) return "right";
  return "bottom";
}

/** 关掉时记下的位置 */
export function slotOf(view: Box, chat: Box): WorkbenchSlot {
  const dock = dockOf(view, chat);
  return { dock, size: Math.round(dock === "bottom" ? view.height : view.width) };
}

/**
 * 在对话的这一边另起一组该多大；对话让不出来给 undefined（不开）。
 * chat 是对话那一组现在的大小——新的一组是从它身上切出来的。
 */
export function sideSize(dock: Dock, chat: Pick<Box, "width" | "height">, remembered?: number): number | undefined {
  const across = dock === "bottom" ? "height" : "width";
  const room = chat[across] - CHAT_MIN[across];
  if (!(room >= VIEW_MIN[across])) return undefined;
  const preset = DEFAULT[dock];
  const want = remembered ?? (preset < 1 ? chat[across] * preset : preset);
  return Math.round(Math.min(room, Math.max(VIEW_MIN[across], want)));
}

export interface OpenView {
  id: string;
  dock: Dock;
}

export type OpenPlan =
  /** 那一边已经有视图：叠进它那一组 */
  | { kind: "within"; reference: string }
  /** 另起一组 */
  | { kind: "side"; dock: Dock; size: number }
  /** 对话让不出地方 */
  | { kind: "noRoom" };

/** open 是现在开着的视图和它们各在哪一边；slot 是这个视图记过的位置，fallback 是清单里的默认停靠边 */
export function planOpen(
  open: readonly OpenView[],
  chat: Pick<Box, "width" | "height">,
  slot: WorkbenchSlot | undefined,
  fallback: Dock,
): OpenPlan {
  const dock = slot?.dock ?? fallback;
  const neighbour = open.find((v) => v.dock === dock);
  if (neighbour) return { kind: "within", reference: neighbour.id };
  const size = sideSize(dock, chat, slot?.size);
  return size === undefined ? { kind: "noRoom" } : { kind: "side", dock, size };
}
