import type { IslandLayout, Rect } from "../../../../server/src/contract/island.ts";

/**
 * 鼠标这一点落在岛的哪儿：
 * - `island`：岛本身，接收点击、该展开；
 * - `pinned`：只接收点击、不展开；
 * - `none`：穿透到背后的 app。
 *
 * 展开着：整个面板都是 `island`（在岛上挪来挪去不收起）。
 *
 * 收起着：
 * - 黑色刘海那一条是 `island`。只有它会让岛展开（product.md 第 102 条，用户 2026-12-08：
 *   鼠标放到歌词上就展开不对，要碰到黑色岛区才展开）。
 * - 常驻行里真画出来的组件是 `pinned`：能点，但不展开。
 * - 组件之间的空隙、不放歌时透明隐藏的歌词是 `none`，背后的 app 照样能点、能拖（用户 2026-12-04 截图）。
 * - 常驻行垫着整块底色（背景选「面板」）时，整行都是 `pinned`。
 */
export type IslandSpot = "island" | "pinned" | "none";

export function islandHit(o: {
  open: boolean;
  layout: IslandLayout;
  /** 常驻行垫着整块底色 */
  solidPinned: boolean;
  x: number;
  y: number;
  /** 这一点上有没有组件真画出来的东西（只在要看时才问，问一次要查 DOM） */
  painted: () => boolean;
}): IslandSpot {
  const { layout, x, y } = o;
  if (o.open) return contains(layout.panel, x, y) ? "island" : "none";
  if (contains(layout.rest, x, y)) return "island";
  const pinned = layout.pinnedPanel;
  if (!pinned || !contains(pinned, x, y)) return "none";
  return o.solidPinned || o.painted() ? "pinned" : "none";
}

export const contains = (r: Rect, x: number, y: number) =>
  x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;

/** 组件格（widget-tile.tsx）的外壳：`data-enter-tile` 那一层和它里面撑满的 `data-tile-body`，本身不画东西 */
interface Hit {
  closest(selector: string): unknown;
  hasAttribute(name: string): boolean;
}

/** elementFromPoint 拿到的元素是不是组件真画出来的内容（不是空壳、不是格子之间的空隙） */
export function isPainted(el: Hit | null): boolean {
  if (!el) return false;
  const tile = el.closest("[data-enter-tile]");
  return tile !== null && tile !== el && !el.hasAttribute("data-tile-body");
}
