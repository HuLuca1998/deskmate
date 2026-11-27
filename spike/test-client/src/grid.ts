/**
 * 方格网格（用户 2026-11-27 定）：
 * - 只规定 1×1 是多大；1×1 正好放一个按钮。
 * - 面板几列几行由用户自己设，列数和行数可以不等。
 * - 模块占整数个格子。
 *
 * 1×1 取 44×44：这是一个圆形图标按钮舒服的点击大小。间距和边距是测试取值，还没定。
 */
export const GRID = { cell: 44, gap: 8, pad: 12 } as const;

/** 面板可以设的范围。最少 4 列，否则展开后比收起时的岛还窄 */
export const GRID_LIMITS = {
  minCols: 4,
  maxCols: 10,
  minRows: 1,
  maxRows: 6,
} as const;

export function clampGrid(
  cols: number,
  rows: number,
): { cols: number; rows: number } {
  const clamp = (value: number, min: number, max: number) =>
    Number.isFinite(value)
      ? Math.min(max, Math.max(min, Math.round(value)))
      : min;
  return {
    cols: clamp(cols, GRID_LIMITS.minCols, GRID_LIMITS.maxCols),
    rows: clamp(rows, GRID_LIMITS.minRows, GRID_LIMITS.maxRows),
  };
}

/** w×h 个格子连同中间的间距占多少像素（不含面板边距） */
export function span(cells: number): number {
  return cells * GRID.cell + (cells - 1) * GRID.gap;
}

/**
 * cols×rows 的展开面板有多大。
 * head 是面板顶上那一行（岛收起时的高度）；面板不会比收起时的岛更窄。
 */
export function panelSize(
  cols: number,
  rows: number,
  head: number,
  minWidth = 0,
): { width: number; height: number } {
  return {
    width: Math.max(GRID.pad * 2 + span(cols), minWidth),
    height: head + span(rows) + GRID.pad,
  };
}

export interface ModuleSpec {
  kind: string;
  /** 占几列 */
  w: number;
  /** 占几行 */
  h: number;
}

export interface Placement extends ModuleSpec {
  /** 左上角所在的列、行，从 0 开始 */
  x: number;
  y: number;
}

/**
 * 把模块依次放进网格：每个模块从上到下、从左到右找第一个放得下的位置，放不下就跳过。
 * 以后用户自定义摆放时，这里换成读用户存的位置；现在只用来摆占位模块。
 */
export function pack(
  cols: number,
  rows: number,
  wanted: ModuleSpec[],
): Placement[] {
  const used = new Set<string>();
  const key = (x: number, y: number) => `${x},${y}`;
  const fits = (x: number, y: number, m: ModuleSpec) => {
    for (let dy = 0; dy < m.h; dy++) {
      for (let dx = 0; dx < m.w; dx++) {
        if (used.has(key(x + dx, y + dy))) return false;
      }
    }
    return true;
  };
  const placed: Placement[] = [];
  for (const m of wanted) {
    let done = false;
    for (let y = 0; !done && y + m.h <= rows; y++) {
      for (let x = 0; !done && x + m.w <= cols; x++) {
        if (!fits(x, y, m)) continue;
        for (let dy = 0; dy < m.h; dy++) {
          for (let dx = 0; dx < m.w; dx++) used.add(key(x + dx, y + dy));
        }
        placed.push({ ...m, x, y });
        done = true;
      }
    }
  }
  return placed;
}

/** 测试用的占位模块：两个按钮、几块大模块，剩下的格子先放按钮，再留空位 */
export function samplePlacements(cols: number, rows: number): Placement[] {
  const button: ModuleSpec = { kind: "button", w: 1, h: 1 };
  const wanted: ModuleSpec[] = [
    { kind: "pr", w: 2, h: 1 },
    button,
    button,
    { kind: "todo", w: 4, h: 2 },
    { kind: "status", w: 4, h: 1 },
    { kind: "mail", w: 2, h: 1 },
  ];
  const total = cols * rows;
  const extraButtons = Array<ModuleSpec>(6).fill(button);
  const empties = Array<ModuleSpec>(total).fill({ kind: "empty", w: 1, h: 1 });
  return pack(cols, rows, [...wanted, ...extraButtons, ...empties]);
}

/** 一块玻璃的位置和圆角，坐标以岛窗口内容区左上角为原点 */
export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
  /** 给了就画成纯色块而不是玻璃：[红, 绿, 蓝, 不透明度]，各 0～1 */
  fill?: [number, number, number, number];
  /** 纯色块只圆下面两个角 */
  bottomOnly?: boolean;
}

/** 面板背景下面两个角的圆角 */
export const PANEL_RADIUS = 26;

/** "#rrggbb" 拆成 0～1 的红绿蓝；不是这个格式就返回 undefined */
export function parseHex(color: string): [number, number, number] | undefined {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!match) return undefined;
  const channel = (hex: string | undefined) =>
    Number.parseInt(hex ?? "0", 16) / 255;
  return [channel(match[1]), channel(match[2]), channel(match[3])];
}

/** 这个颜色算不算浅色——浅色背景上的字要换成深色 */
export function isLight(color: string): boolean {
  const rgb = parseHex(color);
  if (!rgb) return false;
  const [r, g, b] = rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.6;
}

/**
 * 面板背景色块的位置：整块面板，从屏幕上沿到面板下沿多留一圈边距。
 * 交给原生层画——它要垫在玻璃块的下面，网页层画不到那里。
 */
export function backgroundRegion(
  panel: { x: number; y: number; width: number; height: number },
  color: string,
): Region | undefined {
  const rgb = parseHex(color);
  if (!rgb) return undefined;
  return {
    x: panel.x,
    y: panel.y,
    width: panel.width,
    height: panel.height + GRID.pad,
    radius: PANEL_RADIUS,
    fill: [...rgb, 1],
    bottomOnly: true,
  };
}

/** 多格模块的圆角；1×1 的按钮是正圆 */
export const MODULE_RADIUS = 22;

/**
 * 每个模块在岛窗口里的像素位置，给原生毛玻璃用——玻璃要垫在和模块一模一样的位置上。
 * panel 是展开面板在岛窗口里的位置，head 是面板顶上那一行的高度。空位不垫玻璃。
 */
export function moduleRegions(
  modules: Placement[],
  cols: number,
  panel: { x: number; y: number; width: number },
  head: number,
): Region[] {
  const step = GRID.cell + GRID.gap;
  const left = panel.x + (panel.width - span(cols)) / 2;
  const top = panel.y + head + GRID.pad;
  return modules
    .filter((m) => m.kind !== "empty")
    .map((m) => ({
      x: left + m.x * step,
      y: top + m.y * step,
      width: span(m.w),
      height: span(m.h),
      radius: m.kind === "button" ? GRID.cell / 2 : MODULE_RADIUS,
    }));
}
