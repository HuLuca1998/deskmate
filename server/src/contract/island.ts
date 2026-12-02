/**
 * 灵动岛的几何（product.md 第 20、22、26、55 条；docs/rules/05-electron.md §1、§4）：纯函数，主进程摆窗口、页面画岛都用这一份。
 * 坐标都是屏幕点（pt）。数值来自测试客户端里实测过的那一版（tmp/spike/test-client 的 sizes.ts、grid.ts）。
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

/** 岛上的格子：1×1 固定 44，间距 8，四周留 12（第 26、47 条：岛上不缩放） */
export const ISLAND_CELL = { cell: 44, gap: 8, pad: 12 } as const;

/** 展开面板能设几列几行。最少 4 列，不然展开后比收起时还窄 */
export const ISLAND_GRID_LIMITS = {
  minCols: 4,
  maxCols: 10,
  minRows: 1,
  maxRows: 6,
} as const;

/** 收起时的三档：小的藏在菜单栏里，中的和菜单栏齐平，大的下沿露出菜单栏一点 */
export type IslandSize = "s" | "m" | "l";
export const ISLAND_SIZES: readonly IslandSize[] = ["s", "m", "l"];

/** 有刘海的屏幕上，摄像头那一块有多宽（测试客户端里量的 MacBook Pro 14"） */
export const CAMERA_WIDTH = 188;

/** 岛窗口在岛的左右和下方多留的一圈：画阴影、顶上的内凹圆角 */
export const WINDOW_MARGIN = 24;

/** 菜单栏多高：工作区的上沿减去屏幕的上沿；量不到（自动隐藏菜单栏）按 24 算 */
export function menuBarHeight(bounds: Rect, workArea: Rect): number {
  return Math.max(workArea.y - bounds.y, 24);
}

/**
 * 这块屏幕有没有刘海。Electron 拿不到系统的 safeAreaInsets，只能推：
 * 内建屏幕、菜单栏比普通的 24 高出一截（有刘海的 MacBook 上是 32 以上），就当有摄像头挡着。
 */
export function hasCamera(internal: boolean, menuBar: number): boolean {
  return internal && menuBar >= 30;
}

/**
 * 收起时多大。有摄像头时正中那块被挡住，两边各留出一翼给宠物活动（第 55 条），
 * 一翼约是岛高的 1.6 倍。
 */
export function restSize(
  size: IslandSize,
  menuBar: number,
  camera: boolean,
): Size {
  const tier = {
    s: { width: 140, height: menuBar - 6 },
    m: { width: 190, height: menuBar },
    l: { width: 240, height: menuBar + 6 },
  }[size];
  if (!camera) return tier;
  const wing = Math.ceil(tier.height * 1.6);
  return {
    width: Math.max(tier.width, CAMERA_WIDTH + wing * 2),
    height: tier.height,
  };
}

/** 岛下面两个角的圆角：跟着岛的高度。岛页面画它，舞台缩回岛时底块的角也要和它一样 */
export const restRadius = (height: number) =>
  Math.min(16, Math.max(8, Math.round(height * 0.42)));

/** n 格连着排有多长 */
export const span = (n: number) =>
  n * ISLAND_CELL.cell + (n - 1) * ISLAND_CELL.gap;

/**
 * 展开后多大：顶上一条和收起时一样高（接着刘海），下面隔一个间距是格子，四周留 12；
 * 不会比收起时窄。
 */
export function panelSize(cols: number, rows: number, rest: Size): Size {
  return {
    width: Math.max(ISLAND_CELL.pad * 2 + span(cols), rest.width),
    height: rest.height + ISLAND_CELL.gap + span(rows) + ISLAND_CELL.pad,
  };
}

/**
 * 岛窗口：屏幕顶部正中，按收起、展开里大的那个再留一圈。
 * 它是唯一会接收点击的覆盖窗口，所以只开这么大，绝不盖满屏幕（05-electron §2）。
 */
export function windowRect(bounds: Rect, rest: Size, panel: Size): Rect {
  const width = Math.max(rest.width, panel.width) + WINDOW_MARGIN * 2;
  const height = Math.max(rest.height, panel.height) + WINDOW_MARGIN;
  return {
    x: bounds.x + Math.round((bounds.width - width) / 2),
    y: bounds.y,
    width,
    height,
  };
}

/** 某个大小在岛窗口里的位置：贴顶、水平居中 */
export function rectInWindow(win: Size, size: Size): Rect {
  return {
    x: Math.round((win.width - size.width) / 2),
    y: 0,
    width: size.width,
    height: size.height,
  };
}

/** 主进程交给岛页面的：都在岛窗口自己的坐标里 */
export interface IslandLayout {
  /** 收起时 */
  rest: Rect;
  /** 展开时（含顶上那一条） */
  panel: Rect;
  /** 常驻显示前几行时，收起态的可交互/可见区域（pinnedRows > 0 时才有，product.md 第 72 条） */
  pinnedPanel?: Rect;
  cols: number;
  rows: number;
  /** 收起时顶部常驻显示的行数（0～rows） */
  pinnedRows: number;
  /** 摄像头挡住的宽度，没有就是 0 */
  camera: number;
}

/** 整套算下来：屏幕 → 窗口在哪、岛在窗口里哪 */
export function islandLayout(
  screen: { bounds: Rect; workArea: Rect; internal: boolean },
  island: { size: IslandSize; cols: number; rows: number; pinnedRows?: number },
): { window: Rect; layout: IslandLayout } {
  const menuBar = menuBarHeight(screen.bounds, screen.workArea);
  const camera = hasCamera(screen.internal, menuBar);
  const rest = restSize(island.size, menuBar, camera);
  const panel = panelSize(island.cols, island.rows, rest);
  const win = windowRect(screen.bounds, rest, panel);
  const pinnedRows = Math.min(
    island.rows,
    Math.max(0, Math.round(island.pinnedRows ?? 0)),
  );
  const pinnedPanel =
    pinnedRows > 0
      ? rectInWindow(win, panelSize(island.cols, pinnedRows, rest))
      : undefined;
  return {
    window: win,
    layout: {
      rest: rectInWindow(win, rest),
      panel: rectInWindow(win, panel),
      ...(pinnedPanel ? { pinnedPanel } : {}),
      cols: island.cols,
      rows: island.rows,
      pinnedRows,
      camera: camera ? CAMERA_WIDTH : 0,
    },
  };
}

const isRect = (v: unknown): v is Rect => {
  if (typeof v !== "object" || v === null) return false;
  const r = v as Record<string, unknown>;
  return ["x", "y", "width", "height"].every(
    (k) => typeof r[k] === "number" && Number.isFinite(r[k]),
  );
};

/** 收的一端（岛页面）检查：外形不对就不收 */
export function readIslandLayout(raw: unknown): IslandLayout | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const count = (v: unknown, min: number, max: number) =>
    Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
  if (
    !isRect(r.rest) ||
    !isRect(r.panel) ||
    !count(r.cols, ISLAND_GRID_LIMITS.minCols, ISLAND_GRID_LIMITS.maxCols) ||
    !count(r.rows, ISLAND_GRID_LIMITS.minRows, ISLAND_GRID_LIMITS.maxRows) ||
    typeof r.camera !== "number"
  ) {
    return undefined;
  }
  const rows = r.rows as number;
  const pinnedRows =
    r.pinnedRows === undefined
      ? 0
      : count(r.pinnedRows, 0, rows)
        ? (r.pinnedRows as number)
        : undefined;
  if (pinnedRows === undefined) return undefined;
  if (r.pinnedPanel !== undefined && !isRect(r.pinnedPanel)) return undefined;
  return {
    rest: r.rest,
    panel: r.panel,
    ...(r.pinnedPanel ? { pinnedPanel: r.pinnedPanel } : {}),
    cols: r.cols as number,
    rows,
    pinnedRows,
    camera: r.camera,
  };
}
