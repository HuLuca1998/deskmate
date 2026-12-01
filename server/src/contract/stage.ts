import type { Rect } from "./island.ts";

/**
 * 客户端开、关时的形变（product.md 第 21、63 条）：岛长成客户端、客户端缩回岛。
 * 动画画在一层盖满屏幕、永远点击穿透的「舞台」窗口上（docs/rules/05-electron.md §1、§2）。
 * 主进程经推送 stage.open / stage.close / stage.clear 叫舞台页面动，页面每走完一步经接口报回来。
 */

/** 舞台页面报回来的几步 */
export type StageStep = "opened" | "closeReady" | "closed" | "cleared";
export const STAGE_STEPS: readonly StageStep[] = [
  "opened",
  "closeReady",
  "closed",
  "cleared",
];

export function readStageStep(raw: unknown): StageStep | undefined {
  return STAGE_STEPS.find((s) => s === raw);
}

/** 一次形变：都在舞台窗口自己的坐标里 */
export interface Morph {
  /** 岛收起时在哪 */
  island: Rect;
  /** 客户端窗口在哪 */
  target: Rect;
  /** 客户端窗口的画面（JPEG 的 data URL）；没有就画一副同色的骨架 */
  snapshot: string | null;
  /** 发出的时间（毫秒）：断线重连时补发来的旧形变不播 */
  issuedAt: number;
}

/** 形变发出来多久之后就算过期：重连补发的不播 */
export const MORPH_STALE_MS = 2_000;

const isRect = (v: unknown): v is Rect => {
  if (typeof v !== "object" || v === null) return false;
  const r = v as Record<string, unknown>;
  return ["x", "y", "width", "height"].every(
    (k) => typeof r[k] === "number" && Number.isFinite(r[k]),
  );
};

/** 收的一端检查；外形不对、过期了的不收 */
export function readMorph(raw: unknown, now: number): Morph | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  if (!isRect(r.island) || !isRect(r.target)) return undefined;
  if (
    r.target.width <= 0 ||
    r.target.height <= 0 ||
    r.island.width <= 0 ||
    r.island.height <= 0
  )
    return undefined;
  if (typeof r.issuedAt !== "number" || now - r.issuedAt > MORPH_STALE_MS)
    return undefined;
  const snapshot =
    typeof r.snapshot === "string" &&
    r.snapshot.startsWith("data:image/jpeg;base64,")
      ? r.snapshot
      : null;
  return {
    island: r.island,
    target: r.target,
    snapshot,
    issuedAt: r.issuedAt,
  };
}

/** 屏幕坐标 → 某个窗口里的坐标 */
export function toLocal(rect: Rect, origin: Rect): Rect {
  return {
    x: rect.x - origin.x,
    y: rect.y - origin.y,
    width: rect.width,
    height: rect.height,
  };
}

/** a 整个落在 b 里面 */
export function containsRect(outer: Rect, inner: Rect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}
