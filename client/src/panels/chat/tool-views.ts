import { isProminent } from "../../../../server/src/contract/chat/dispatch-view.ts";
import type { ContextSource } from "../../../../server/src/contract/chat/events.ts";
import type { ToolItem } from "../../../../server/src/contract/chat/fold.ts";
import { pickView, type ReceiptChange, type ToolView } from "../../../../server/src/contract/chat/tool-views.ts";
import { stripRoot } from "./chat-panels.ts";

/**
 * MCP 工具视图与回执的纯函数逻辑（不引 React，有测试，adr-028、adr-027 §6.2）：
 * 标题去掉服务前缀、回执从折叠组里单独浮出、多行改动逐行 diff、原始参数/结果整理。
 */

/** 去掉网关/服务加的双下划线前缀（memo__memory_save → memory_save），没有前缀或前缀后为空则原样返回 */
export function stripToolPrefix(name: string): string {
  const idx = name.indexOf("__");
  if (idx <= 0) return name;
  const rest = name.slice(idx + 2);
  return rest.length > 0 ? rest : name;
}

/** 是否按 MCP 卡片显示（agent 标成 mcp，或带了 mcp/call 元数据） */
export const isMcpTool = (tool: ToolItem): boolean =>
  tool.toolKind === "mcp" || tool.call !== undefined || tool.mcp !== undefined;

/**
 * 卡片行上显示的标题（adr-028 §3）：
 * 回执用回执标题；其余 MCP 优先插件给的 title，其次 mcp.tool/call.tool 去掉前缀；非 MCP 保持老样子。
 */
export function toolDisplayTitle(tool: ToolItem, view: ToolView, root: string | undefined, fallback: string): string {
  if (view.kind === "receipt") {
    return (
      view.receipt.title || tool.call?.title || stripToolPrefix(tool.mcp?.tool ?? tool.call?.tool ?? "") || fallback
    );
  }
  if (isMcpTool(tool)) {
    const clean = stripToolPrefix(tool.mcp?.tool ?? tool.call?.tool ?? "");
    return tool.call?.title || clean || stripRoot(tool.title, root) || fallback;
  }
  return stripRoot((tool.toolKind === "execute" && tool.input) || tool.title, root) || fallback;
}

export type ToolSegment = { kind: "solo"; tool: ToolItem } | { kind: "group"; tools: ToolItem[] };

/**
 * 把连续工具调用切成渲染段：回执和派遣卡片单独成段直接露在消息流里（行上按钮不用点开折叠组就能点，
 * 派遣卡片也不该被「已调用 N 个工具」折进去藏起来）；其余连续工具照旧收在一起（1 条单行，≥2 条折成一组）。
 */
export function splitToolSegments(tools: readonly ToolItem[]): ToolSegment[] {
  const out: ToolSegment[] = [];
  for (const tool of tools) {
    const view = pickView(tool);
    // 回执、涉及某个下级的派遣卡片单独露出；列角色、报计划这类派遣动作照旧收进工具组
    if (view.kind === "receipt" || (view.kind === "dispatch" && isProminent(view.dispatch.action))) {
      out.push({ kind: "solo", tool });
      continue;
    }
    const prev = out[out.length - 1];
    if (prev?.kind === "group") prev.tools.push(tool);
    else out.push({ kind: "group", tools: [tool] });
  }
  return out;
}

// ---- 回执改动逐行 diff ----

export type DiffLine = { kind: "same" | "add" | "del"; text: string };
export type ChangeKind = "added" | "removed" | "changed" | "unchanged";

const MAX_LCS_CELLS = 200_000;

function toLines(text: string): string[] {
  if (text.length === 0) return [];
  return text.replace(/\r\n|\r/g, "\n").split("\n");
}

/** 按行比较两段文本（LCS，先剥公共前后缀；超长时退化为整块删+增，保证线性耗时） */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = toLines(before);
  const b = toLines(after);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) {
    tail++;
  }
  const out: DiffLine[] = [];
  for (let i = 0; i < head; i++) out.push({ kind: "same", text: a[i] ?? "" });

  const aMid = a.slice(head, a.length - tail);
  const bMid = b.slice(head, b.length - tail);
  const m = aMid.length;
  const n = bMid.length;

  if (m === 0) {
    for (const text of bMid) out.push({ kind: "add", text });
  } else if (n === 0) {
    for (const text of aMid) out.push({ kind: "del", text });
  } else if (m * n > MAX_LCS_CELLS) {
    for (const text of aMid) out.push({ kind: "del", text });
    for (const text of bMid) out.push({ kind: "add", text });
  } else {
    const cols = n + 1;
    const dp = new Uint32Array((m + 1) * cols);
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        dp[i * cols + j] =
          aMid[i] === bMid[j]
            ? (dp[(i + 1) * cols + (j + 1)] ?? 0) + 1
            : Math.max(dp[(i + 1) * cols + j] ?? 0, dp[i * cols + (j + 1)] ?? 0);
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (aMid[i] === bMid[j]) {
        out.push({ kind: "same", text: aMid[i] ?? "" });
        i++;
        j++;
      } else if ((dp[(i + 1) * cols + j] ?? 0) >= (dp[i * cols + (j + 1)] ?? 0)) {
        out.push({ kind: "del", text: aMid[i] ?? "" });
        i++;
      } else {
        out.push({ kind: "add", text: bMid[j] ?? "" });
        j++;
      }
    }
    while (i < m) out.push({ kind: "del", text: aMid[i++] ?? "" });
    while (j < n) out.push({ kind: "add", text: bMid[j++] ?? "" });
  }

  for (let i = a.length - tail; i < a.length; i++) out.push({ kind: "same", text: a[i] ?? "" });
  return out;
}

export function diffLineStats(lines: readonly DiffLine[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.kind === "add") added++;
    else if (line.kind === "del") removed++;
  }
  return { added, removed };
}

export function changeKind(change: Pick<ReceiptChange, "before" | "after">): ChangeKind {
  if (change.before === undefined && change.after !== undefined) return "added";
  if (change.before !== undefined && change.after === undefined) return "removed";
  if (change.before === change.after) return "unchanged";
  return "changed";
}

export const isMultilineChange = (change: Pick<ReceiptChange, "before" | "after">): boolean =>
  (change.before?.includes("\n") ?? false) || (change.after?.includes("\n") ?? false);

/** 格式化一段可能是 JSON 的字符串，失败则原样返回 */
export function prettyJsonString(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return JSON.stringify(JSON.parse(trimmed), null, 2);
    } catch {
      return raw;
    }
  }
  return raw;
}

/** 抽出一张 MCP 卡的原始参数与原始结果，给「原始数据」开关展示 */
export function rawToolData(tool: ToolItem): { args?: string; result?: string } {
  const rawArgs = tool.call?.args ?? tool.mcp?.args ?? tool.input;
  const args = rawArgs ? prettyJsonString(rawArgs) : undefined;
  const mcpResult = tool.call?.result ?? tool.result;
  let result: string | undefined;
  if (mcpResult !== undefined) {
    try {
      result = JSON.stringify(mcpResult, null, 2);
    } catch {
      result = mcpResult.text;
    }
  } else if (tool.output) {
    result = prettyJsonString(tool.output);
  }
  return {
    ...(args ? { args } : {}),
    ...(result ? { result } : {}),
  };
}

/** 开场带入标记有没有可展开看的明细（有条目或有超时插件） */
export const contextHasDetails = (sources: readonly ContextSource[]): boolean =>
  sources.some((s) => s.items.length > 0 || s.late === true);
