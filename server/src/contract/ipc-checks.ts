import type { AppInfo, FrameStats, UiCommand } from "./ipc.ts";

/**
 * 跨进程收到的东西逐项检查（docs/rules/05-electron.md §3）：类型、范围、认不认识，
 * 查过才收，坏的丢掉不报错。两头共用这一份。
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

/** 主进程叫页面做的事 */
export function readUiCommand(raw: unknown): UiCommand | undefined {
  const r = record(raw);
  if (!r) return undefined;
  if (r.type === "open-settings") {
    return typeof r.tab === "string"
      ? { type: "open-settings", tab: r.tab }
      : { type: "open-settings" };
  }
  if (r.type === "close-settings" || r.type === "reset-dock") {
    return { type: r.type };
  }
  return undefined;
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
