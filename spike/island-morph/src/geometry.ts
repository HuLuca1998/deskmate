export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DisplayInfo {
  bounds: Rect;
  workArea: Rect;
}

export function menuBarHeight(d: DisplayInfo): number {
  return Math.max(0, d.workArea.y - d.bounds.y);
}

/** 灵动岛收起时的位置：屏幕顶部正中，高度等于菜单栏 */
export function islandRect(d: DisplayInfo, width = 190): Rect {
  return {
    x: d.bounds.x + Math.round((d.bounds.width - width) / 2),
    y: d.bounds.y,
    width,
    height: Math.max(menuBarHeight(d), 24),
  };
}

/**
 * 岛窗口的位置：按岛悬停长大后的尺寸留出空间，所以比岛宽 130、高 34。
 * 它是唯一会接收点击的覆盖窗口，必须保持很小。
 */
export function islandWindowRect(d: DisplayInfo, width = 190): Rect {
  const island = islandRect(d, width);
  const grow = 130;
  return {
    x: island.x - grow / 2,
    y: island.y,
    width: island.width + grow,
    height: island.height + 34,
  };
}

/** 客户端窗口的默认位置：水平居中，略偏上 */
export function clientRect(
  d: DisplayInfo,
  size = { width: 960, height: 640 },
): Rect {
  const width = Math.min(size.width, d.workArea.width - 80);
  const height = Math.min(size.height, d.workArea.height - 80);
  return {
    x: d.workArea.x + Math.round((d.workArea.width - width) / 2),
    y: d.workArea.y + Math.round((d.workArea.height - height) * 0.3),
    width,
    height,
  };
}

/** 屏幕坐标换成覆盖层窗口内的坐标 */
export function toLocal(r: Rect, origin: Rect): Rect {
  return { ...r, x: r.x - origin.x, y: r.y - origin.y };
}

export function contains(outer: Rect, inner: Rect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}
