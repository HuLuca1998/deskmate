import { int, obj, type Shape } from "../contract/chat/shape.ts";

/**
 * 客户端窗口的位置大小记到下次启动（product.md 第 152 条）：存盘读回来逐项查，再放回现在的屏幕。
 * 纯函数，不引 Electron：屏幕的可用区域由调用方（index.ts）交进来。
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const rect = obj({ x: int, y: int, width: int, height: int });

/** 存盘里的那一份：缺项、不是整数、宽高不是正数都当没存过 */
export const readBounds: Shape<Rect> = (raw) => {
  const r = rect(raw);
  return r && r.width > 0 && r.height > 0 ? r : undefined;
};

const clamp = (v: number, min: number, max: number): number =>
  Math.min(Math.max(v, min), Math.max(min, max));

const overlap = (a: Rect, b: Rect): number =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/**
 * 把上次的位置大小放回现在的屏幕：挑和它重叠最多的那块屏，大小不超过这块屏、不小于窗口下限，整个窗口挪进屏内。
 * 上次那块屏不在了（拔了外接屏）：大小留着，放到第一块屏（主屏）正中。一块屏都没有回 undefined。
 */
export function fitBounds(
  saved: Rect,
  areas: readonly Rect[],
  min: { width: number; height: number },
): Rect | undefined {
  const first = areas[0];
  if (!first) return undefined;
  const best = areas.reduce((a, b) =>
    overlap(saved, b) > overlap(saved, a) ? b : a,
  );
  const seen = overlap(saved, best) > 0;
  const area = seen ? best : first;
  const width = clamp(saved.width, min.width, area.width);
  const height = clamp(saved.height, min.height, area.height);
  return {
    x: seen
      ? clamp(saved.x, area.x, area.x + area.width - width)
      : area.x + Math.round((area.width - width) / 2),
    y: seen
      ? clamp(saved.y, area.y, area.y + area.height - height)
      : area.y + Math.round((area.height - height) / 2),
    width,
    height,
  };
}
