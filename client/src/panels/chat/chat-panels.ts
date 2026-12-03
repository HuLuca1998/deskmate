import type { ConfigOption } from "../../../../server/src/contract/chat/views.ts";

/**
 * 对话面板的纯工具函数（不引 React，方便单测）：
 * 面板 id 约定为 `chat:<sessionId>`，以及相对时间、配置项排序、token 计数格式化。
 */

export const CHAT_PANEL_PREFIX = "chat:";

export function chatPanelId(sessionId: string): string {
  return `${CHAT_PANEL_PREFIX}${sessionId}`;
}

export function isChatPanelId(id: string): boolean {
  return id.startsWith(CHAT_PANEL_PREFIX) && id.length > CHAT_PANEL_PREFIX.length;
}

export function sessionIdFromPanel(id: string): string | undefined {
  return isChatPanelId(id) ? id.slice(CHAT_PANEL_PREFIX.length) : undefined;
}

/** 从存下来的 dockview 版面里挑出所有 chat:<id> 面板，重启后先放行，对话清单到了再收掉已删的 */
export function savedChatPanels(raw: unknown): string[] {
  const panels = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>).panels : undefined;
  if (typeof panels !== "object" || panels === null || Array.isArray(panels)) return [];
  return Object.keys(panels).filter(isChatPanelId);
}

export type RelativeTime = { key: "justNow" } | { key: "minutes" | "hours" | "days"; count: number };

/** 侧栏对话右侧的简短相对时间：刚刚 / 5m / 3h / 2d */
export function relativeTimeParts(timestamp: number, now = Date.now()): RelativeTime {
  const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (diffSec < 60) return { key: "justNow" };
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return { key: "minutes", count: diffMin };
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return { key: "hours", count: diffHour };
  return { key: "days", count: Math.floor(diffHour / 24) };
}

const CATEGORY_ORDER: Record<string, number> = {
  model: 0,
  mode: 1,
  thought_level: 2,
};

/** 配置项排序：model、mode、thought_level 排在最前面，其余按原顺序 */
export function sortConfigOptions(options: readonly ConfigOption[]): ConfigOption[] {
  return options
    .map((option, index) => ({ option, index }))
    .sort((a, b) => {
      const ra = a.option.category !== undefined ? (CATEGORY_ORDER[a.option.category] ?? 99) : 99;
      const rb = b.option.category !== undefined ? (CATEGORY_ORDER[b.option.category] ?? 99) : 99;
      return ra !== rb ? ra - rb : a.index - b.index;
    })
    .map((entry) => entry.option);
}

/** 上下文用量数字的紧凑展示（如 32.4k / 200k） */
export function formatTokenCount(count: number): string {
  if (!Number.isFinite(count) || count < 0) return "0";
  if (count >= 1_000_000) {
    const m = count / 1_000_000;
    return `${m >= 10 ? Math.round(m) : Number(m.toFixed(1))}M`;
  }
  if (count >= 1_000) {
    const k = count / 1_000;
    return `${k >= 100 ? Math.round(k) : Number(k.toFixed(1))}k`;
  }
  return String(Math.round(count));
}

/** 计算用量百分比（0–100） */
export function usagePercent(used: number, size: number): number {
  if (!Number.isFinite(used) || !Number.isFinite(size) || size <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((used / size) * 100)));
}
