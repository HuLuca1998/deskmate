import { isRetiredWidget } from "../../../../server/src/contract/placements.ts";

/**
 * 首页的方格（product.md 第 26、47、51 条）：整页 21 列 × 13 行，排版按 1×1 = 44、间距 8；
 * 排好之后整页随面板等比放大缩小，宽和高哪个先顶到边按哪个算。
 * 所以组件只按格子排版，不依赖自己实际有多少像素（docs/rules/06-ui.md §3）。
 */

export interface GridSpec {
  cols: number;
  rows: number;
  /** 一格的边长，排版的基准，不是实际像素 */
  cell: number;
  gap: number;
}

export const HOME_GRID: GridSpec = { cols: 21, rows: 13, cell: 44, gap: 8 };
/** 首页动态铺满整块面板时的格子上限，与 server/src/contract/placements.ts 的 PLACE_GRID.home 一致 */
export const HOME_GRID_MAX: GridSpec = { cols: 60, rows: 40, cell: 44, gap: 8 };

/** 等比缩放的规矩：四周留白，最小、最大倍数（最大免得在大屏上字大得离谱） */
export const HOME_FIT = { margin: 28, min: 0.2, max: 2 };

export interface Size {
  width: number;
  height: number;
}

export interface ContentBounds extends Size {
  left: number;
  top: number;
}

/** 整页按基准排出来有多大 */
export function pageSize(grid: GridSpec): Size {
  return {
    width: grid.cols * grid.cell + (grid.cols - 1) * grid.gap,
    height: grid.rows * grid.cell + (grid.rows - 1) * grid.gap,
  };
}

/**
 * 实际摆着的组件占了整页里哪一块像素范围（非编辑态紧贴内容居中放大，不给空行列留黑边）：
 * 没有组件时退回整页。
 */
export function contentBounds(items: readonly HomeItem[], grid: GridSpec): ContentBounds {
  const full = pageSize(grid);
  if (items.length === 0) return { left: 0, top: 0, ...full };
  let minX = grid.cols;
  let minY = grid.rows;
  let maxX = 0;
  let maxY = 0;
  for (const item of items) {
    if (item.x < minX) minX = item.x;
    if (item.y < minY) minY = item.y;
    if (item.x + item.w > maxX) maxX = item.x + item.w;
    if (item.y + item.h > maxY) maxY = item.y + item.h;
  }
  const cols = maxX - minX;
  const rows = maxY - minY;
  if (cols <= 0 || rows <= 0) return { left: 0, top: 0, ...full };
  const step = grid.cell + grid.gap;
  return {
    left: minX * step,
    top: minY * step,
    width: cols * grid.cell + (cols - 1) * grid.gap,
    height: rows * grid.cell + (rows - 1) * grid.gap,
  };
}

/** 按内容边界（或整页）算出以左上角为原点的 translate + scale，让内容正好居中（或按 anchorY 视觉居中）填满面板 */
export function fitViewTransform(
  pane: Size,
  bounds: ContentBounds,
  fit: { margin: number; min: number; max: number; anchorY?: number } = HOME_FIT,
): { tx: number; ty: number; scale: number } {
  const scale = fitScale(pane, bounds, fit);
  const cx = bounds.left + bounds.width / 2;
  const cy = bounds.top + bounds.height / 2;
  const halfH = (bounds.height * scale) / 2;
  const desiredCy = pane.height * (fit.anchorY ?? 0.5);
  const targetCy =
    pane.height >= halfH * 2 + fit.margin * 2
      ? Math.min(pane.height - fit.margin - halfH, Math.max(fit.margin + halfH, desiredCy))
      : pane.height / 2;
  return {
    tx: Math.round((pane.width / 2 - cx * scale) * 100) / 100,
    ty: Math.round((targetCy - cy * scale) * 100) / 100,
    scale,
  };
}

/** 整页该放大缩小到多少倍：宽和高哪个先顶到边按哪个算，夹在最小、最大之间 */
export function fitScale(pane: Size, page: Size, fit = HOME_FIT): number {
  if (page.width <= 0 || page.height <= 0) return 1;
  const scale = Math.min((pane.width - fit.margin * 2) / page.width, (pane.height - fit.margin * 2) / page.height);
  if (!Number.isFinite(scale)) return 1;
  return Math.min(fit.max, Math.max(fit.min, scale));
}

/**
 * 按首页当前面板大小动态铺满格子（product.md 第 78 条）：
 * 既保住已有摆法里的全部组件不被裁掉，又把上下左右剩余空间补满整数格，彻底消除大片黑带。
 */
export function fillHomeGrid(
  pane: Size,
  items: readonly HomeItem[],
  margin = 12,
): { grid: GridSpec; tx: number; ty: number; scale: number } {
  const { cell, gap } = HOME_GRID;
  const step = cell + gap;
  const availW = Math.max(cell, pane.width - margin * 2);
  const availH = Math.max(cell, pane.height - margin * 2);
  let needCols = 1;
  let needRows = 1;
  for (const item of items) {
    if (item.x + item.w > needCols) needCols = item.x + item.w;
    if (item.y + item.h > needRows) needRows = item.y + item.h;
  }
  needCols = Math.min(HOME_GRID_MAX.cols, needCols);
  needRows = Math.min(HOME_GRID_MAX.rows, needRows);
  const needW = needCols * cell + (needCols - 1) * gap;
  const needH = needRows * cell + (needRows - 1) * gap;
  const baseScale = Math.min(1, availW / needW, availH / needH);
  const safeScale = Number.isFinite(baseScale) && baseScale > 0 ? Math.max(HOME_FIT.min, baseScale) : 1;
  const cols = Math.min(HOME_GRID_MAX.cols, Math.max(needCols, Math.floor((availW / safeScale + gap) / step)));
  const rows = Math.min(HOME_GRID_MAX.rows, Math.max(needRows, Math.floor((availH / safeScale + gap) / step)));
  const grid: GridSpec = { cols, rows, cell, gap };
  const full = pageSize(grid);
  const tf = fitViewTransform(pane, { left: 0, top: 0, ...full }, { margin, min: HOME_FIT.min, max: 1.15 });
  return { grid, ...tf };
}

/** 占几格 */
export interface CellSize {
  w: number;
  h: number;
}

/** 首页上摆着的一项：哪个组件、在哪一格、占几格 */
export interface HomeItem extends CellSize {
  /** 这一项自己的编号，同一个组件可以摆多次 */
  key: string;
  widget: string;
  x: number;
  y: number;
}

function isCount(value: unknown, min: number, max: number): value is number {
  return Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
}

function overlaps(a: HomeItem, b: HomeItem): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * 把一份来路不明的摆法一项一项按规矩放回去（以后摆法会存盘、会由 AI 给）：
 * 组件不认识的、尺寸它不支持的、出界的、和前面重叠的、编号重复的都丢掉。
 * 只能放到空格子上，不把别的挤开（product.md 第 30 条）。
 */
export function placeItems(
  raw: readonly unknown[],
  sizesOf: (widget: string) => readonly CellSize[] | undefined,
  grid: GridSpec,
): HomeItem[] {
  const placed: HomeItem[] = [];
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null) continue;
    const r = entry as Record<string, unknown>;
    if (typeof r.key !== "string" || typeof r.widget !== "string") continue;
    const { key, widget } = r;
    if (placed.some((p) => p.key === key)) continue;
    const sizes = sizesOf(widget);
    if (!sizes?.some((s) => s.w === r.w && s.h === r.h)) continue;
    if (!isCount(r.w, 1, grid.cols) || !isCount(r.h, 1, grid.rows)) continue;
    if (!isCount(r.x, 0, grid.cols - r.w) || !isCount(r.y, 0, grid.rows - r.h)) {
      continue;
    }
    const item: HomeItem = { key, widget, x: r.x, y: r.y, w: r.w, h: r.h };
    if (placed.some((p) => overlaps(p, item))) continue;
    placed.push(item);
  }
  return placed;
}

/**
 * 摆法里认不出的那些（插件被停用、卸掉了）：位置留着（adr-009 §5、product.md 待定第 1 条），
 * 画成「已停用」的淡格子。出界的、和认得出的或前面的淡格子重叠的不画（但存的时候照样留着）。
 */
export function placeMissing(
  raw: readonly HomeItem[],
  live: readonly HomeItem[],
  grid: Pick<GridSpec, "cols" | "rows">,
): HomeItem[] {
  const out: HomeItem[] = [];
  for (const item of raw) {
    if (isRetiredWidget(item.widget)) continue;
    if (live.some((l) => l.key === item.key)) continue;
    if (!isCount(item.w, 1, grid.cols) || !isCount(item.h, 1, grid.rows)) continue;
    if (!isCount(item.x, 0, grid.cols - item.w) || !isCount(item.y, 0, grid.rows - item.h)) continue;
    if ([...live, ...out].some((o) => overlaps(o, item))) continue;
    out.push(item);
  }
  return out;
}
