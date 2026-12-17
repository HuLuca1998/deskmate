import type { EventType, ServerEvent } from "../../../server/src/contract/api/events.ts";
import type { PluginInfo } from "../../../server/src/contract/plugins/info.ts";
import { PLUGIN_ID } from "../../../server/src/contract/plugins/manifest.ts";
import { pluginPanelId } from "./plugin-panels.ts";

/**
 * 插件出错原因的分类与辅助纯函数（product.md 第 101 条）：
 * 宿主报上来的 error 多是英文机器短句（process gone: crashed、not responding、load failed……），
 * 界面不直接扔给主人，先归成四类用自然语言说明，原文收在可展开的详情里。
 */

export type PluginErrorKind = "crash" | "unresponsive" | "startup" | "other";

const CRASH_RE = /^(?:process gone(?::|$)|host window closed$)|\b(?:crashed|crash|oom)\b/i;
const UNRESPONSIVE_RE = /\b(?:not responding|unresponsive)\b/i;
const STARTUP_RE = /^(?:load failed(?::|$)|err\.plugin\.)|\bactivate\b/i;

/** 把宿主报的英文原因归成四类：崩溃、没响应、起不来、其他 */
export function classifyPluginError(error: string | undefined): PluginErrorKind {
  const text = error?.trim();
  if (!text) return "other";
  if (CRASH_RE.test(text)) return "crash";
  if (UNRESPONSIVE_RE.test(text)) return "unresponsive";
  if (STARTUP_RE.test(text)) return "startup";
  return "other";
}

/** 离自动重启还剩几秒（向上取整，不小于 0）；没有 retryAt 或非法值时返回 undefined */
export function retrySecondsLeft(retryAt: number | undefined, now: number): number | undefined {
  if (retryAt === undefined || !Number.isFinite(retryAt) || retryAt < 0) return undefined;
  return Math.max(0, Math.ceil((retryAt - now) / 1000));
}

export interface PluginFailedPayload {
  id: string;
  error?: string;
}

/** 校验 plugins.failed 推送的内容（硬规矩 4：跨进程/网络数据逐项查） */
export function readPluginFailed(raw: unknown): PluginFailedPayload | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !PLUGIN_ID.test(r.id)) return undefined;
  const error = typeof r.error === "string" && r.error.trim().length > 0 ? r.error.trim().slice(0, 300) : undefined;
  return { id: r.id, ...(error ? { error } : {}) };
}

export type PluginFailedTarget = { kind: "panel"; panelId: string } | { kind: "settings"; tab: string };

/** 点击「插件已停止」提示时跳到哪里：优先打开它的第一个菜单面板，没有菜单项就进该插件的设置页 */
export function pluginFailedTarget(plugins: readonly PluginInfo[], pluginId: string): PluginFailedTarget {
  const plugin = plugins.find((p) => p.manifest.id === pluginId);
  const firstMenu = plugin?.manifest.menu[0];
  if (firstMenu) return { kind: "panel", panelId: pluginPanelId(pluginId, firstMenu.id) };
  return { kind: "settings", tab: `plugin:${pluginId}` };
}

export interface EventReplayGuard {
  /** 每次建立推送连接前调一次：带 ?since= 重连传 true，首次连接传 false */
  onConnect(reconnecting: boolean): void;
  /** 收到一条事件：返回它是不是实时新事件（重连补发或序号重复的事件返回 false） */
  onEvent(event: Pick<ServerEvent, "type" | "seq">): boolean;
}

/**
 * 区分实时事件与重连补发事件：server/src/http/event-socket.ts 在带 ?since= 重连时
 * 会先同步补发断线期间漏掉的事件（或发 reset），紧接着发一条 ping，之后才是实时推送。
 * 因此重连后在第一条 ping / reset 到达之前收到的都是旧事件，不补弹一次性提示（如 plugins.failed）。
 */
/**
 * 一次性的事件：叫界面当时做一件事（开关设置、关面板、打开文件、弹提示）。断线重连补发回来的不再执行——
 * 那是几分钟前的指令。状态类的事件（xxx.changed）不在这里，补发回来照常写进缓存。
 */
export const ONE_SHOT: ReadonlySet<EventType> = new Set([
  "ui.openSettings",
  "ui.closeSettings",
  "ui.closePanel",
  "ui.resetDock",
  "ui.openTarget",
  "permissions.needed",
  "plugins.failed",
  // 插件 2.0 推给页面的（broadcast、数据变了）：重连补发会让页面收两遍
  "plugins.event",
]);

/**
 * 页面地址上的 ?since=：客户端窗口关久了被销毁、点开时重建（adr-035 §5.4），主进程把重建那一刻的事件序号带过来，
 * 新页面从那之后补收——重建期间发的「打开设置」「打开文件」不丢，而且当成实时的执行。没有、坏的是 0
 */
export function sinceFromUrl(search: string): number {
  const raw = new URLSearchParams(search).get("since");
  if (!raw || !/^\d{1,15}$/.test(raw)) return 0;
  return Number(raw);
}

export function createEventReplayGuard(): EventReplayGuard {
  let replaying = false;
  let maxSeq = 0;
  return {
    onConnect(reconnecting: boolean) {
      replaying = reconnecting;
    },
    onEvent(event: Pick<ServerEvent, "type" | "seq">) {
      if (event.type === "ping" || event.type === "reset") {
        replaying = false;
        return false;
      }
      if (event.seq > 0) {
        if (event.seq <= maxSeq) return false;
        maxSeq = event.seq;
      }
      return !replaying;
    },
  };
}
