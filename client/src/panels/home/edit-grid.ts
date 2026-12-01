import type { CellSize, GridSpec, HomeItem } from "./grid.ts";

/**
 * 编辑时的格子规矩（product.md 第 30、48、50 条）：只能放到空格子上，不挤开别人；
 * 拖的时候按组件左上角离哪一格最近来对格子。纯函数，首页和灵动岛共用，测试直接喂。
 */

export interface Cell {
  x: number;
  y: number;
}

const step = (grid: GridSpec) => grid.cell + grid.gap;

/** 这一项放在 (x, y) 行不行：不出界、不和别的（除了它自己）重叠 */
export function canPlace(
  items: readonly HomeItem[],
  size: CellSize,
  at: Cell,
  grid: Pick<GridSpec, "cols" | "rows">,
  ignoreKey?: string,
): boolean {
  if (at.x < 0 || at.y < 0 || at.x + size.w > grid.cols || at.y + size.h > grid.rows) return false;
  return !items.some(
    (o) => o.key !== ignoreKey && at.x < o.x + o.w && o.x < at.x + size.w && at.y < o.y + o.h && o.y < at.y + size.h,
  );
}

/** 组件左上角在格子坐标里的 (left, top)（按 44 的基准、没缩放）→ 最近的那一格，夹在格子里 */
export function cellNear(left: number, top: number, size: CellSize, grid: GridSpec): Cell {
  const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), Math.max(max, 0));
  return {
    x: clamp(Math.round(left / step(grid)), grid.cols - size.w),
    y: clamp(Math.round(top / step(grid)), grid.rows - size.h),
  };
}

/** 第一个放得下的空位：从上到下、从左到右 */
export function firstFree(items: readonly HomeItem[], size: CellSize, grid: GridSpec): Cell | undefined {
  for (let y = 0; y + size.h <= grid.rows; y++) {
    for (let x = 0; x + size.w <= grid.cols; x++) {
      if (canPlace(items, size, { x, y }, grid)) return { x, y };
    }
  }
  return undefined;
}

/** 空着的格子：编辑时画成虚线框 */
export function emptyCells(items: readonly HomeItem[], grid: Pick<GridSpec, "cols" | "rows">): Cell[] {
  const out: Cell[] = [];
  for (let y = 0; y < grid.rows; y++) {
    for (let x = 0; x < grid.cols; x++) {
      if (!items.some((o) => x >= o.x && x < o.x + o.w && y >= o.y && y < o.y + o.h)) out.push({ x, y });
    }
  }
  return out;
}

export function moveItem(items: readonly HomeItem[], key: string, to: Cell): HomeItem[] {
  return items.map((o) => (o.key === key ? { ...o, x: to.x, y: to.y } : o));
}

export function removeItem(items: readonly HomeItem[], key: string): HomeItem[] {
  return items.filter((o) => o.key !== key);
}

/** 加一个组件：放到给的格子（放不下就不加），没给就放第一个空位；编号用组件名加一个没用过的序号 */
export function addItem(
  items: readonly HomeItem[],
  widget: string,
  size: CellSize,
  grid: GridSpec,
  at?: Cell,
): HomeItem[] | undefined {
  const cell = at ?? firstFree(items, size, grid);
  if (!cell || !canPlace(items, size, cell, grid)) return undefined;
  const base = widget.replace(/^.*\./, "");
  let n = 1;
  while (items.some((o) => o.key === `${base}-${n}`)) n++;
  return [...items, { key: `${base}-${n}`, widget, x: cell.x, y: cell.y, w: size.w, h: size.h }];
}
