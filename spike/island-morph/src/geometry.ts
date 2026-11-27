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

/** 把 r 平移进 outer（覆盖层被系统压到菜单栏下方时，岛跟着挂到菜单栏下沿） */
export function shiftInto(r: Rect, outer: Rect): Rect {
  const x = Math.min(Math.max(r.x, outer.x), outer.x + outer.width - r.width);
  const y = Math.min(Math.max(r.y, outer.y), outer.y + outer.height - r.height);
  return { ...r, x, y };
}
