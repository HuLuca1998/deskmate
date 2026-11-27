export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * placed  —— 窗口留在了请求的位置（压进了菜单栏那一行）
 * clamped —— 被系统推到了菜单栏下沿或更低
 * moved   —— 位置变了，但仍有一部分在菜单栏那一行里
 */
export type Verdict = "placed" | "clamped" | "moved";

export function judge(
  requested: Rect,
  actual: Rect,
  menuBarBottom: number,
): Verdict {
  if (actual.y === requested.y) return "placed";
  if (actual.y >= menuBarBottom) return "clamped";
  return "moved";
}
