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

/** 等比缩放的规矩：四周留白，最小、最大倍数（最大免得在大屏上字大得离谱） */
export const HOME_FIT = { margin: 28, min: 0.2, max: 2 };

export interface Size {
  width: number;
  height: number;
}

/** 整页按基准排出来有多大 */
export function pageSize(grid: GridSpec): Size {
  return {
    width: grid.cols * grid.cell + (grid.cols - 1) * grid.gap,
    height: grid.rows * grid.cell + (grid.rows - 1) * grid.gap,
  };
}

/** 整页该放大缩小到多少倍：宽和高哪个先顶到边按哪个算，夹在最小、最大之间 */
export function fitScale(pane: Size, page: Size, fit = HOME_FIT): number {
  if (page.width <= 0 || page.height <= 0) return 1;
  const scale = Math.min((pane.width - fit.margin * 2) / page.width, (pane.height - fit.margin * 2) / page.height);
  if (!Number.isFinite(scale)) return 1;
  return Math.min(fit.max, Math.max(fit.min, scale));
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
    if (live.some((l) => l.key === item.key)) continue;
    if (!isCount(item.w, 1, grid.cols) || !isCount(item.h, 1, grid.rows)) continue;
    if (!isCount(item.x, 0, grid.cols - item.w) || !isCount(item.y, 0, grid.rows - item.h)) continue;
    if ([...live, ...out].some((o) => overlaps(o, item))) continue;
    out.push(item);
  }
  return out;
}
