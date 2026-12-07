import type { McpServerView, McpToolView, McpTransport } from "../../../../../server/src/contract/mcp.ts";
import type { Translate } from "../../../i18n/use-t.ts";

/**
 * MCP 界面纯逻辑（docs/adr-016-MCP集中管理.md）：
 * 审批卡未钉版本检查、整服务调用前状态推导、出错原因翻词条、表单参数与键值整理、列表与工具搜索、设置跳转定位。
 */

/** 命令里用了 npx / uvx，且参数里没有带 @数字 版本号时返回 true（审批卡加提示） */
export function isUnpinnedRunner(transport: McpTransport): boolean {
  if (transport.kind !== "stdio") return false;
  const base = transport.command.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  if (base !== "npx" && base !== "uvx") return false;
  return !transport.args.some((arg) => /.@\d/.test(arg));
}

/** 有工具单独改过「调用前」、和整个服务的默认值不一样时返回 true（界面提示「各工具单独设置」） */
export function approvalMixed(server: Pick<McpServerView, "approval" | "tools">): boolean {
  return server.tools.some((tool) => tool.approval !== server.approval);
}

/** 出错原因：以 err. 开头按 messages: 词条翻，否则原样按纯文本显示 */
export function formatMcpError(error: string, t: Translate): { text: string; raw: boolean } {
  if (error.startsWith("err.")) return { text: t(`messages:${error}`), raw: false };
  return { text: error, raw: true };
}

/** 表单里的参数文本框：每行一个参数，空行略过 */
export function parseArgsLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export interface KeyValueRow {
  id: string;
  key: string;
  value: string;
}

/** 表单里的环境变量 / 请求头键值表：去掉空键，保留值（值允许为空串） */
export function parseKeyValues(rows: readonly Pick<KeyValueRow, "key" | "value">[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const row of rows) {
    const key = row.key.trim();
    if (!key) continue;
    out[key] = row.value;
  }
  return out;
}

/** 单个工具搜索：工具名、显示名、暴露名或说明命中即可 */
export function matchesToolQuery(tool: McpToolView, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    tool.name.toLowerCase().includes(q) ||
    (tool.title?.toLowerCase().includes(q) ?? false) ||
    tool.description.toLowerCase().includes(q) ||
    tool.exposedAs.toLowerCase().includes(q)
  );
}

/** MCP 列表搜索：服务名、来源名、说明、地址/命令、或任一工具名与说明命中即可 */
export function matchesServerQuery(server: McpServerView, sourceName: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (
    server.name.toLowerCase().includes(q) ||
    server.description.toLowerCase().includes(q) ||
    server.target.toLowerCase().includes(q) ||
    sourceName.toLowerCase().includes(q)
  ) {
    return true;
  }
  return server.tools.some((tool) => matchesToolQuery(tool, q));
}

/** 从插件设置子菜单跳到「设置 → MCP」时，顺带记住要点开哪一行服务 */
let pendingFocusId: string | undefined;
const focusListeners = new Set<() => void>();

export function focusMcpServer(serverId: string): void {
  pendingFocusId = serverId;
  for (const listener of focusListeners) listener();
}

export function consumeMcpFocus(): string | undefined {
  const next = pendingFocusId;
  pendingFocusId = undefined;
  return next;
}

export function subscribeMcpFocus(listener: () => void): () => void {
  focusListeners.add(listener);
  return () => focusListeners.delete(listener);
}
