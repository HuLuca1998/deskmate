/**
 * 推送事件（docs/rules/15-api.md §6）：类型表、事件的形状、SSE 的拼和拆。
 * server 发、界面和命令行收，用的都是这一份。
 */
export const EVENT_TYPES = [
  "workspace.grantRequested",
  "workspace.grantClosed",
  "workspace.grantsChanged",
  "workspace.pushRequested",
  "workspace.pushClosed",
  "settings.changed",
  "update.changed",
  "ui.openSettings",
  "ui.closeSettings",
  "ui.closePanel",
  "ui.resetDock",
  "ui.editingChanged",
  "ui.openTarget",
  "placements.changed",
  "pins.changed",
  "island.changed",
  "stage.open",
  "stage.close",
  "stage.clear",
  "drag.changed",
  "permissions.changed",
  "permissions.needed",
  "media.changed",
  "discord.changed",
  "plugins.changed",
  "plugins.failed",
  "plugins.widgetView",
  "plugins.settingsChanged",
  "plugins.desktopChanged",
  /** 插件 2.0：推给某个插件页面的（设置、数据变了，broadcast），{ id, type, ... } */
  "plugins.event",
  "storage.changed",
  "mcp.changed",
  "projects.changed",
  "roles.changed",
  "goals.changed",
  "sessions.changed",
  "sessions.meta",
  "sessions.event",
  "owner.changed",
  "environment.changed",
  "codex.changed",
  "agents.changed",
  "reset",
  "ping",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export interface ServerEvent {
  seq: number;
  type: EventType;
  /** ISO 时间 */
  at: string;
  /** 各类型自己的内容；收的一端按类型再查（settings.changed 用 readSettings……） */
  payload: unknown;
}

/** 拼成一段 SSE：id 是序号（续传时浏览器和命令行带回 Last-Event-ID），event 是类型 */
export function formatSse(
  event: ServerEvent,
  json = JSON.stringify(event),
): string {
  return `id: ${event.seq}\nevent: ${event.type}\ndata: ${json}\n\n`;
}

/** 收到的一条事件：外形对、类型认识才收 */
export function readEvent(raw: unknown): ServerEvent | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const type = EVENT_TYPES.find((t) => t === r.type);
  if (
    !type ||
    typeof r.seq !== "number" ||
    !Number.isInteger(r.seq) ||
    typeof r.at !== "string"
  ) {
    return undefined;
  }
  return { seq: r.seq, type, at: r.at, payload: r.payload };
}

/**
 * 从收到的字节流里拆出完整的事件：按空行切，每段里取 data 行拼起来解析。
 * 返回拆出来的事件和剩下不完整的那一截（下一块数据到了接着拼）。坏的段丢掉。
 */
export function parseSse(buffer: string): {
  events: ServerEvent[];
  rest: string;
} {
  const parts = buffer.replace(/\r\n/g, "\n").split("\n\n");
  const rest = parts.pop() ?? "";
  const events: ServerEvent[] = [];
  for (const part of parts) {
    const data = part
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (!data) continue;
    try {
      const event = readEvent(JSON.parse(data));
      if (event) events.push(event);
    } catch {
      // 一段坏的数据：丢掉，不影响后面的
    }
  }
  return { events, rest };
}
