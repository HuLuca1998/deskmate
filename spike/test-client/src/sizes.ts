import type { DisplayInfo, Rect } from "./geometry";

export type TierId = "s" | "m" | "l";

export interface Size {
  width: number;
  height: number;
}

export interface Tier extends Size {
  id: TierId;
  label: string;
  /** 这一档的特点 */
  note: string;
}

export function menuBarHeight(d: DisplayInfo): number {
  return Math.max(d.workArea.y - d.bounds.y, 24);
}

/**
 * 静态（收起）尺寸 3 档。高度跟着菜单栏走：
 * 小档藏在菜单栏里，中档和菜单栏齐平，大档下沿露出菜单栏。
 */
export function staticTiers(menuBar: number): Tier[] {
  return [
    {
      id: "s",
      label: "小",
      width: 140,
      height: menuBar - 6,
      note: "比菜单栏矮，完全藏在菜单栏里",
    },
    {
      id: "m",
      label: "中",
      width: 190,
      height: menuBar,
      note: "和菜单栏一样高",
    },
    {
      id: "l",
      label: "大",
      width: 240,
      height: menuBar + 6,
      note: "比菜单栏高，下沿露出来一点",
    },
  ];
}

export function findTier(tiers: Tier[], id: TierId): Tier {
  const tier = tiers.find((t) => t.id === id);
  if (!tier) throw new Error(`没有这一档：${id}`);
  return tier;
}

/** 岛窗口在岛的左右和下方多留的一圈，用来画阴影和顶部的内凹圆角 */
export const WINDOW_MARGIN = 24;

/**
 * 岛窗口的位置：屏幕顶部正中，按收起与展开两个尺寸里较大的那个再留一圈边。
 * 它是唯一会接收点击的覆盖窗口，所以只开到展开面板那么大，绝不盖满屏幕。
 */
export function islandWindowRect(
  d: DisplayInfo,
  rest: Size,
  panel: Size,
): Rect {
  const width = Math.max(rest.width, panel.width) + WINDOW_MARGIN * 2;
  const height = Math.max(rest.height, panel.height) + WINDOW_MARGIN;
  return {
    x: d.bounds.x + Math.round((d.bounds.width - width) / 2),
    y: d.bounds.y,
    width,
    height,
  };
}

/** 某个尺寸在岛窗口内的位置：贴顶、水平居中 */
export function rectInWindow(win: Rect, size: Size): Rect {
  return {
    x: Math.round((win.width - size.width) / 2),
    y: 0,
    width: size.width,
    height: size.height,
  };
}

/** 透明度只允许 30%～100%：再低岛上的字就看不清了 */
export function clampAlpha(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(1, Math.max(0.3, Math.round(value * 100) / 100));
}
