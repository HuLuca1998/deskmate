import { ISLAND_GRID_LIMITS } from "./island.ts";

/**
 * 组件的摆法（product.md 第 25、30、31、48、49 条）：首页和灵动岛各有一份，存在主进程，几个窗口共用。
 * 这里只查外形（格子编号、占几格、在不在格子里）；组件认不认识、支不支持这个尺寸、重不重叠，
 * 由界面按组件登记处再排一遍（client 的 placeItems）。
 */

/** 摆在哪：首页、灵动岛 */
export type Place = "home" | "island";
export const PLACES: readonly Place[] = ["home", "island"];

export interface Placement {
  /** 这一项自己的编号，同一个组件可以摆多次 */
  key: string;
  /** 组件 id（system.media、demo.clock……） */
  widget: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 每处的格子最多多大（首页随窗口动态铺满，上限 60×40；岛上按设置能到的最大） */
export const PLACE_GRID: Record<Place, { cols: number; rows: number }> = {
  home: { cols: 60, rows: 40 },
  island: {
    cols: ISLAND_GRID_LIMITS.maxCols,
    rows: ISLAND_GRID_LIMITS.maxRows,
  },
};

/** 一处最多摆多少项：防一份异常大的摆法 */
export const MAX_ITEMS = 120;

const KEY = /^[\w-]{1,40}$/;
const WIDGET = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/;

export function readPlace(raw: unknown): Place | undefined {
  return PLACES.find((p) => p === raw);
}

const int = (v: unknown, min: number, max: number): v is number =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

/**
 * 已下线的占位系统组件 id（product.md 第 126 条）：
 * 读旧存盘的首页 / 灵动岛摆法时直接滤掉，不留「已停用」空壳；
 * 不在这张表里的不认识 id（例如暂时停用或未装上的插件组件）仍照旧保留。
 */
export const RETIRED_WIDGETS: ReadonlySet<string> = new Set([
  "system.focus",
  "system.wifi",
  "system.bluetooth",
  "system.volume",
  "system.brightness",
  "system.apps",
  "system.battery",
]);

export function isRetiredWidget(widget: unknown): boolean {
  return typeof widget === "string" && RETIRED_WIDGETS.has(widget);
}

export function filterRetiredPlacements(
  items: readonly Placement[],
): Placement[] {
  return items.filter((item) => !isRetiredWidget(item.widget));
}

/** 一份摆法：不是数组就不收；数组里外形不对、已下线、出界、编号重复的项丢掉 */
export function readPlacements(
  raw: unknown,
  place: Place,
): Placement[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const { cols, rows } = PLACE_GRID[place];
  const out: Placement[] = [];
  for (const entry of raw.slice(0, MAX_ITEMS)) {
    if (typeof entry !== "object" || entry === null) continue;
    const r = entry as Record<string, unknown>;
    if (
      typeof r.key !== "string" ||
      !KEY.test(r.key) ||
      typeof r.widget !== "string" ||
      !WIDGET.test(r.widget)
    ) {
      continue;
    }
    if (isRetiredWidget(r.widget)) continue;
    if (
      !int(r.w, 1, cols) ||
      !int(r.h, 1, rows) ||
      !int(r.x, 0, cols - r.w) ||
      !int(r.y, 0, rows - r.h)
    )
      continue;
    if (out.some((p) => p.key === r.key)) continue;
    out.push({ key: r.key, widget: r.widget, x: r.x, y: r.y, w: r.w, h: r.h });
  }
  return out;
}

/**
 * 界面取回来的摆法：没存过是 null（界面用自己的默认摆法）；回了东西却认不出要抛错，不能当成没存过——
 * 当成没存过，首页就画默认摆法，主人一编辑，默认摆法整份存回去，原来的摆法就被盖掉了
 */
export function placementsFrom(raw: unknown, place: Place): Placement[] | null {
  if (raw === null) return null;
  const items = readPlacements(raw, place);
  if (!items) throw new Error("placements: unreadable");
  return items;
}
