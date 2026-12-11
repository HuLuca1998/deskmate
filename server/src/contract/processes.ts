/**
 * Deskmate 起着的进程（adr-030 §9）：本体（core）和经看护器起的 agent、MCP 下游、插件后台。
 * 接口 GET /api/v1/app/listProcesses 回这个；内存、CPU 是问的那一刻量的，量不到就没有。
 */
export type ProcessKind = "core" | "agent" | "mcp" | "plugin";
export type ProcessState = "starting" | "running" | "stopping" | "exited";

export interface ProcessView {
  /** 谁：core、agent:<会话>、mcp:<服务>、plugin:<插件> */
  key: string;
  kind: ProcessKind;
  pid?: number;
  state: ProcessState;
  startedAt: number;
  exitedAt?: number;
  /** 怎么退的（退了的才有） */
  exit?: string;
  /** 常驻内存，KB */
  rssKb?: number;
  /** 累计用掉的 CPU，毫秒 */
  cpuMs?: number;
  /** 最后一点 stderr：出事了看这个 */
  stderrTail?: string;
}

const KINDS: readonly ProcessKind[] = ["core", "agent", "mcp", "plugin"];
const STATES: readonly ProcessState[] = [
  "starting",
  "running",
  "stopping",
  "exited",
];

const count = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined;

function readOne(raw: unknown): ProcessView | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const kind = KINDS.find((k) => k === r.kind);
  const state = STATES.find((s) => s === r.state);
  const startedAt = count(r.startedAt);
  if (typeof r.key !== "string" || !r.key || !kind || !state || !startedAt)
    return undefined;
  const out: ProcessView = { key: r.key.slice(0, 200), kind, state, startedAt };
  const pid = count(r.pid);
  if (pid) out.pid = pid;
  const exitedAt = count(r.exitedAt);
  if (exitedAt) out.exitedAt = exitedAt;
  if (typeof r.exit === "string") out.exit = r.exit.slice(0, 200);
  const rss = count(r.rssKb);
  if (rss !== undefined) out.rssKb = rss;
  const cpu = count(r.cpuMs);
  if (cpu !== undefined) out.cpuMs = cpu;
  if (typeof r.stderrTail === "string" && r.stderrTail)
    out.stderrTail = r.stderrTail.slice(-4000);
  return out;
}

/** 收的一端：外形不对的项丢掉 */
export function readProcesses(raw: unknown): ProcessView[] {
  const list =
    typeof raw === "object" && raw !== null
      ? (raw as Record<string, unknown>).processes
      : undefined;
  return Array.isArray(list)
    ? list.map(readOne).filter((p): p is ProcessView => p !== undefined)
    : [];
}
