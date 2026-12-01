/** 一段动画每一帧的耗时（docs/rules/08-motion.md §2），界面量完交给 server 打出来 */
export interface FrameStats {
  label: string;
  frames: number;
  medianMs: number;
  maxMs: number;
  slowFrames: number;
  /** 从动作到第一帧等了多久 */
  waitMs: number;
}

/** 这台电脑和这一版 app 的基本情况：左下角的主人菜单用 */
export interface AppInfo {
  /** 主人：这台电脑的使用者（macOS 的用户名） */
  owner: string;
  version: string;
}

/** 本机 HTTP 服务在哪、令牌是什么：preload 交给界面（docs/rules/15-api.md §1） */
export interface Endpoint {
  base: string;
  token: string;
}

/**
 * 接口收到的东西逐项检查（docs/rules/05-electron.md §3、15-api.md §3）：类型、范围、认不认识，
 * 查过才收，坏的丢掉。server、界面、命令行共用这一份。
 */

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function finite(value: unknown, min: number, max: number): number | undefined {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max
    ? value
    : undefined;
}

/** 页面报上来的帧耗时 */
export function readFrameStats(raw: unknown): FrameStats | undefined {
  const r = record(raw);
  if (!r || typeof r.label !== "string" || !/^[\w-]{1,32}$/.test(r.label)) {
    return undefined;
  }
  const frames = finite(r.frames, 0, 100_000);
  const medianMs = finite(r.medianMs, 0, 60_000);
  const maxMs = finite(r.maxMs, 0, 60_000);
  const slowFrames = finite(r.slowFrames, 0, 100_000);
  const waitMs = finite(r.waitMs, 0, 60_000);
  if (
    frames === undefined ||
    medianMs === undefined ||
    maxMs === undefined ||
    slowFrames === undefined ||
    waitMs === undefined
  ) {
    return undefined;
  }
  return { label: r.label, frames, medianMs, maxMs, slowFrames, waitMs };
}

/** 存下来的版面最多多大：一个正常的版面只有几 KB，远超这个数说明不对劲 */
export const DOCK_MAX_BYTES = 256 * 1024;

/**
 * 存下来的 dockview 版面。只查外形（是对象、有 grid 和 panels、不太大）；
 * 给了 knownPanels 时里面的面板还都得是认识的（主进程不认识面板，只查外形，页面再查一遍）。
 * 细节交给 dockview 读，读不了就退回默认版面。
 */
export function readSavedDock(
  raw: unknown,
  knownPanels?: readonly string[],
): Record<string, unknown> | null {
  const r = record(raw);
  if (!r || !record(r.grid)) return null;
  const panels = record(r.panels);
  if (!panels) return null;
  const ids = Object.keys(panels);
  if (ids.length === 0) return null;
  if (knownPanels && ids.some((id) => !knownPanels.includes(id))) {
    return null;
  }
  try {
    if (JSON.stringify(r).length > DOCK_MAX_BYTES) return null;
  } catch {
    // 有循环引用之类、根本转不成 JSON 的，不收
    return null;
  }
  return r;
}

/** 主进程给的主人和版本：两项都是不太长的字符串才收 */
export function readAppInfo(raw: unknown): AppInfo | undefined {
  const r = record(raw);
  if (!r) return undefined;
  const ok = (v: unknown): v is string =>
    typeof v === "string" && v.length > 0 && v.length <= 200;
  return ok(r.owner) && ok(r.version)
    ? { owner: r.owner, version: r.version }
    : undefined;
}

/** preload 交来的地址和令牌：地址只认本机 http，令牌是不太长的字符串 */
export function readEndpoint(raw: unknown): Endpoint | undefined {
  const r = record(raw);
  if (!r || typeof r.base !== "string" || typeof r.token !== "string")
    return undefined;
  if (
    !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(r.base) ||
    r.token.length < 16 ||
    r.token.length > 200
  )
    return undefined;
  return { base: r.base, token: r.token };
}
