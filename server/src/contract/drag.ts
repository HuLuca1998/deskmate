import type { Rect } from "./island.ts";

/**
 * 从组件库拖组件到首页、灵动岛（product.md 第 49、50、52 条）：
 * 组件库窗口按下后捉住鼠标，把鼠标在屏幕上的位置经接口报给主进程；主进程判断在首页、岛上还是别处，
 * 推 drag.changed 给影子层（画跟着鼠标的影子）、首页和岛（画「放在这里」的框、松手时自己放）。
 * 坐标都是屏幕点（pt）。
 */
export type DragPhase = "start" | "move" | "end" | "cancel";
export const DRAG_PHASES: readonly DragPhase[] = [
  "start",
  "move",
  "end",
  "cancel",
];

/** 现在在哪：首页（客户端窗口上）、岛上（展开的面板上）、别处 */
export type DragOver = "home" | "island" | "free";

export interface DragUpdate {
  phase: DragPhase;
  /** 组件 id */
  widget: string;
  /** 拖的是哪种尺寸 */
  w: number;
  h: number;
  /** 鼠标在屏幕上的位置 */
  x: number;
  y: number;
  /** 这一次拖动里的第几次报告：同时有两个请求在路上时可能后发先到，主进程丢掉比已处理的旧的移动 */
  seq?: number;
}

export interface DragState extends DragUpdate {
  over: DragOver;
  /** 首页现在缩放的倍数：影子到了首页上按它画（第 52 条） */
  homeScale: number;
}

const WIDGET = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/;
const record = (raw: unknown) =>
  typeof raw === "object" && raw !== null
    ? (raw as Record<string, unknown>)
    : undefined;
const finite = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
const size = (v: unknown) =>
  Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 21;

/** 组件库报来的一次：外形不对就不收 */
export function readDragUpdate(raw: unknown): DragUpdate | undefined {
  const r = record(raw);
  const phase = DRAG_PHASES.find((p) => p === r?.phase);
  if (!r || !phase || typeof r.widget !== "string" || !WIDGET.test(r.widget))
    return undefined;
  if (!size(r.w) || !size(r.h) || !finite(r.x) || !finite(r.y))
    return undefined;
  const seq =
    Number.isInteger(r.seq) && (r.seq as number) >= 0
      ? (r.seq as number)
      : undefined;
  return {
    phase,
    widget: r.widget,
    w: r.w as number,
    h: r.h as number,
    x: r.x,
    y: r.y,
    ...(seq === undefined ? {} : { seq }),
  };
}

/** 收推送的一端（影子层、首页、岛）检查 */
export function readDragState(raw: unknown): DragState | undefined {
  const base = readDragUpdate(raw);
  const r = record(raw);
  const over = (["home", "island", "free"] as const).find((o) => o === r?.over);
  if (!base || !over || !finite(r?.homeScale)) return undefined;
  return { ...base, over, homeScale: r.homeScale as number };
}

export function contains(rect: Rect, x: number, y: number): boolean {
  return (
    x >= rect.x &&
    x < rect.x + rect.width &&
    y >= rect.y &&
    y < rect.y + rect.height
  );
}
