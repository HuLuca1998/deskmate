import type { ProcessKind } from "../../../../server/src/contract/processes.ts";
import type { ProcessRow } from "../../lib/processes.ts";

export interface ParsedProcessKey {
  /** plugin / mcp 的目标 id，可用于查显示名与触发重启 */
  targetId?: string;
  /** agent 的命令名（去掉随机后缀与路径前缀） */
  agentCommand?: string;
}

export type UptimeParts =
  | { unit: "s"; s: number }
  | { unit: "m"; m: number; s: number }
  | { unit: "h"; h: number; m: number }
  | { unit: "d"; d: number; h: number };

export type ExitReason =
  | { kind: "clean" }
  | { kind: "code"; code: string }
  | { kind: "signal"; signal: string }
  | { kind: "raw"; text: string };

export interface ProcessSummary {
  active: number;
  exited: number;
  totalRssKb?: number;
}

function baseCommand(cmd: string): string {
  const slash = Math.max(cmd.lastIndexOf("/"), cmd.lastIndexOf("\\"));
  return slash >= 0 ? cmd.slice(slash + 1) || cmd : cmd;
}

/** 解析进程 key：core、agent:<命令>:<随机>、mcp:<服务 id>、plugin:<插件 id> */
export function parseProcessKey(key: string, kind: ProcessKind): ParsedProcessKey {
  if (kind === "core") return {};
  if (kind === "plugin") {
    const id = key.startsWith("plugin:") ? key.slice("plugin:".length) : "";
    return id ? { targetId: id } : {};
  }
  if (kind === "mcp") {
    const id = key.startsWith("mcp:") ? key.slice("mcp:".length) : "";
    return id ? { targetId: id } : {};
  }
  const rest = key.startsWith("agent:") ? key.slice("agent:".length) : key;
  const lastColon = rest.lastIndexOf(":");
  const rawCommand = lastColon > 0 ? rest.slice(0, lastColon) : rest;
  const agentCommand = baseCommand(rawCommand.trim()) || key;
  return { agentCommand };
}

/** 稳定的行唯一标识（同一 key 重启后可能有历史退出记录共存） */
export function processRowId(row: Pick<ProcessRow, "key" | "pid" | "startedAt">): string {
  return `${row.key}#${row.pid ?? "none"}#${row.startedAt}`;
}

/** 只有插件和 MCP 行允许重启，本体与 agent 不给重启 */
export function canRestartProcess(row: Pick<ProcessRow, "key" | "kind">): boolean {
  return (row.kind === "plugin" || row.kind === "mcp") && Boolean(parseProcessKey(row.key, row.kind).targetId);
}

/** 解析给人看的名字：插件和 MCP 优先用已登记显示名，查不到回退 id */
export function resolveProcessName(
  row: Pick<ProcessRow, "key" | "kind">,
  lookup: {
    coreLabel: string;
    pluginName(id: string): string | undefined;
    mcpName(id: string): string | undefined;
  },
): string {
  if (row.kind === "core") return lookup.coreLabel;
  const parsed = parseProcessKey(row.key, row.kind);
  if (row.kind === "agent") return parsed.agentCommand ?? row.key;
  if (row.kind === "plugin") return parsed.targetId ? lookup.pluginName(parsed.targetId) || parsed.targetId : row.key;
  return parsed.targetId ? lookup.mcpName(parsed.targetId) || parsed.targetId : row.key;
}

/** 常驻内存（KB → MB，统一一位小数方便等宽对齐） */
export function formatMemoryMb(rssKb: number | undefined): string | undefined {
  if (rssKb === undefined || !Number.isFinite(rssKb) || rssKb < 0) return undefined;
  return `${(rssKb / 1024).toFixed(1)} MB`;
}

/** CPU 占用（%，统一一位小数；首次采样没有时回 undefined） */
export function formatCpuPercent(cpuPercent: number | undefined): string | undefined {
  if (cpuPercent === undefined || !Number.isFinite(cpuPercent) || cpuPercent < 0) return undefined;
  return `${cpuPercent.toFixed(1)}%`;
}

/** 起了多久：在跑算到现在，已退算到退出时刻 */
export function splitDuration(startedAt: number, now: number, exitedAt?: number): UptimeParts | undefined {
  const end = exitedAt ?? now;
  if (!Number.isFinite(startedAt) || !Number.isFinite(end)) return undefined;
  const totalSec = Math.max(0, Math.floor((end - startedAt) / 1000));
  if (totalSec < 60) return { unit: "s", s: totalSec };
  const totalMin = Math.floor(totalSec / 60);
  if (totalMin < 60) return { unit: "m", m: totalMin, s: totalSec % 60 };
  const totalHours = Math.floor(totalMin / 60);
  if (totalHours < 24) return { unit: "h", h: totalHours, m: totalMin % 60 };
  return { unit: "d", d: Math.floor(totalHours / 24), h: totalHours % 24 };
}

/** 解析看护器记录的退出原因（"exit 0" / "exit 1" / "exit SIGTERM" / 错误文本） */
export function parseExitReason(exit: string | undefined): ExitReason | undefined {
  const trimmed = exit?.trim();
  if (!trimmed) return undefined;
  if (trimmed === "exit 0") return { kind: "clean" };
  const codeMatch = /^exit\s+(-?\d+)$/.exec(trimmed);
  if (codeMatch?.[1]) return { kind: "code", code: codeMatch[1] };
  const sigMatch = /^exit\s+(SIG[A-Z0-9]+)$/.exec(trimmed);
  if (sigMatch?.[1]) return { kind: "signal", signal: sigMatch[1] };
  return { kind: "raw", text: trimmed };
}

/** 汇总运行中数量、已退出数量与活跃进程总内存 */
export function summarizeProcesses(rows: readonly ProcessRow[]): ProcessSummary {
  let active = 0;
  let exited = 0;
  let rssSum = 0;
  let hasRss = false;
  for (const row of rows) {
    if (row.state === "exited") {
      exited++;
      continue;
    }
    active++;
    if (row.rssKb !== undefined && Number.isFinite(row.rssKb) && row.rssKb >= 0) {
      rssSum += row.rssKb;
      hasRss = true;
    }
  }
  return { active, exited, ...(hasRss ? { totalRssKb: rssSum } : {}) };
}
