/**
 * 方格网格（用户 2026-11-27 定）：
 * - 只规定 1×1 是多大；1×1 正好放一个按钮。
 * - 面板几列几行由用户自己设，列数和行数可以不等。
 * - 模块占整数个格子，放在哪由用户自己摆。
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

/** w 个格子连同中间的间距占多少像素（不含面板边距） */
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

// ---------- 模块的摆放 ----------

export interface ModuleSpec {
  /** 模块的种类，对应模块库里的一项 */
  kind: string;
  /** 占几列 */
  w: number;
  /** 占几行 */
  h: number;
}

/** 摆在网格里的一个模块 */
export interface Placed extends ModuleSpec {
  /** 同一种模块可以放多个，所以每个都有自己的编号 */
  id: string;
  /** 左上角所在的列、行，从 0 开始 */
  x: number;
  y: number;
}

export interface Cell {
  x: number;
  y: number;
}

/**
 * item 能不能放在 (x, y)：不出界，也不压到别的模块。
 * 挪动一个已有的模块时把它自己的 id 传给 ignoreId，免得和原位置的自己冲突。
 */
export function canPlace(
  layout: Placed[],
  item: { w: number; h: number },
  x: number,
  y: number,
  cols: number,
  rows: number,
  ignoreId?: string,
): boolean {
  if (![x, y, item.w, item.h].every(Number.isInteger)) return false;
  if (item.w < 1 || item.h < 1) return false;
  if (x < 0 || y < 0 || x + item.w > cols || y + item.h > rows) return false;
  return !layout.some(
    (p) =>
      p.id !== ignoreId &&
      x < p.x + p.w &&
      p.x < x + item.w &&
      y < p.y + p.h &&
      p.y < y + item.h,
  );
}

/** 从上到下、从左到右找第一个放得下 item 的位置 */
export function firstFree(
  layout: Placed[],
  item: { w: number; h: number },
  cols: number,
  rows: number,
): Cell | undefined {
  for (let y = 0; y + item.h <= rows; y++) {
    for (let x = 0; x + item.w <= cols; x++) {
      if (canPlace(layout, item, x, y, cols, rows)) return { x, y };
    }
  }
  return undefined;
}

/** 给新模块起一个不重复的编号 */
export function nextId(layout: Placed[], kind: string): string {
  const used = new Set(layout.map((p) => p.id));
  for (let n = 1; ; n++) {
    const id = `${kind}-${n}`;
    if (!used.has(id)) return id;
  }
}

/**
 * 添加一个模块。给了 at 就放在那里，没给就放到第一个空位。
 * 放不下时返回 undefined，布局不变。
 */
export function addModule(
  layout: Placed[],
  spec: ModuleSpec,
  cols: number,
  rows: number,
  at?: Cell,
): Placed[] | undefined {
  const cell = at ?? firstFree(layout, spec, cols, rows);
  if (!cell || !canPlace(layout, spec, cell.x, cell.y, cols, rows)) {
    return undefined;
  }
  const placed: Placed = {
    id: nextId(layout, spec.kind),
    kind: spec.kind,
    w: spec.w,
    h: spec.h,
    x: cell.x,
    y: cell.y,
  };
  return [...layout, placed];
}

/** 把一个模块挪到 (x, y)。挪不过去时返回 undefined，布局不变 */
export function moveModule(
  layout: Placed[],
  id: string,
  x: number,
  y: number,
  cols: number,
  rows: number,
): Placed[] | undefined {
  const target = layout.find((p) => p.id === id);
  if (!target || !canPlace(layout, target, x, y, cols, rows, id)) {
    return undefined;
  }
  return layout.map((p) => (p.id === id ? { ...p, x, y } : p));
}

export function removeModule(layout: Placed[], id: string): Placed[] {
  return layout.filter((p) => p.id !== id);
}

/**
 * 网格改了大小之后重排：还放得下的模块留在原地，
 * 出界的挪到第一个空位，实在放不下的才拿掉。
 */
export function refit(layout: Placed[], cols: number, rows: number): Placed[] {
  const kept: Placed[] = [];
  const displaced: Placed[] = [];
  for (const p of layout) {
    if (canPlace(kept, p, p.x, p.y, cols, rows)) kept.push(p);
    else displaced.push(p);
  }
  for (const p of displaced) {
    const cell = firstFree(kept, p, cols, rows);
    if (cell) kept.push({ ...p, ...cell });
  }
  return kept;
}

/** 依次把一组模块放进空网格，放不下的跳过 */
export function pack(
  cols: number,
  rows: number,
  wanted: ModuleSpec[],
): Placed[] {
  let layout: Placed[] = [];
  for (const spec of wanted) {
    layout = addModule(layout, spec, cols, rows) ?? layout;
  }
  return layout;
}

/** 还没被占的格子 */
export function emptyCells(
  layout: Placed[],
  cols: number,
  rows: number,
): Cell[] {
  const cells: Cell[] = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      if (canPlace(layout, { w: 1, h: 1 }, x, y, cols, rows))
        cells.push({ x, y });
    }
  }
  return cells;
}

/** 指针落在网格里的哪一格。px、py 是相对网格左上角的像素；可以是负数或出界 */
export function cellAt(px: number, py: number): Cell {
  const step = GRID.cell + GRID.gap;
  return { x: Math.floor(px / step), y: Math.floor(py / step) };
}

// ---------- 交给原生层的区域 ----------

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

/** 多格模块的圆角；1×1 的按钮是正圆 */
export const MODULE_RADIUS = 22;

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

/**
 * 每个模块在岛窗口里的像素位置，给原生毛玻璃用——玻璃要垫在和模块一模一样的位置上。
 * panel 是展开面板在岛窗口里的位置，head 是面板顶上那一行的高度。
 */
export function moduleRegions(
  modules: Placed[],
  cols: number,
  panel: { x: number; y: number; width: number },
  head: number,
): Region[] {
  const step = GRID.cell + GRID.gap;
  const left = panel.x + (panel.width - span(cols)) / 2;
  const top = panel.y + head + GRID.pad;
  return modules.map((m) => ({
    x: left + m.x * step,
    y: top + m.y * step,
    width: span(m.w),
    height: span(m.h),
    // 1×1 永远是一个圆形按钮
    radius: m.w === 1 && m.h === 1 ? GRID.cell / 2 : MODULE_RADIUS,
  }));
}
