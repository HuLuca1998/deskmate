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

/** 客户端窗口的默认位置：水平居中，略偏上 */
export function clientRect(
  d: DisplayInfo,
  size = { width: 1120, height: 700 },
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

/** 屏幕坐标换成某个窗口内的坐标 */
export function toLocal(r: Rect, origin: Rect): Rect {
  return { ...r, x: r.x - origin.x, y: r.y - origin.y };
}

/** 窗口内的坐标换成屏幕坐标 */
export function toScreen(r: Rect, origin: Rect): Rect {
  return { ...r, x: r.x + origin.x, y: r.y + origin.y };
}

export function contains(outer: Rect, inner: Rect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}
