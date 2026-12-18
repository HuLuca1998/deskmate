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

/** 形变的底块打开时弹簧略冲过一点；舞台比「岛 + 客户端」四周各多留这么多（点） */
export const STAGE_MARGIN = 48;

/**
 * 舞台这次要盖多大（屏幕坐标）：岛和客户端窗口的并集，四周留 STAGE_MARGIN，不出屏幕。
 * 舞台不再铺满整屏：画面合成交给 CPU 后，每个窗口按自己的大小留画面缓冲，整屏舞台一块就 14 MB
 * （2560×1440 一倍屏，Retina 上四倍），开合后一直留着（adr-035 补记）。
 */
export function stageArea(island: Rect, target: Rect, screen: Rect): Rect {
  const left = Math.max(
    screen.x,
    Math.floor(Math.min(island.x, target.x) - STAGE_MARGIN),
  );
  const top = Math.max(
    screen.y,
    Math.floor(Math.min(island.y, target.y) - STAGE_MARGIN),
  );
  const right = Math.min(
    screen.x + screen.width,
    Math.ceil(
      Math.max(island.x + island.width, target.x + target.width) + STAGE_MARGIN,
    ),
  );
  const bottom = Math.min(
    screen.y + screen.height,
    Math.ceil(
      Math.max(island.y + island.height, target.y + target.height) +
        STAGE_MARGIN,
    ),
  );
  return { x: left, y: top, width: right - left, height: bottom - top };
}
