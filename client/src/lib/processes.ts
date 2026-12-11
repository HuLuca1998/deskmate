import type { ProcessKind, ProcessView } from "../../../server/src/contract/processes.ts";

/** 一行进程，加上按两次采样算出的 CPU 占用（%，单核 100） */
export interface ProcessRow extends ProcessView {
  cpuPercent?: number;
}

export interface ProcessSample {
  at: number;
  list: ProcessView[];
}

/** 同一个进程（key + pid 都一样）两次采样之间 CPU 毫秒数的差 ÷ 经过的毫秒；第一次、换了进程、时间没走都不算 */
export function withCpuPercent(prev: ProcessSample | undefined, next: ProcessSample): ProcessRow[] {
  const span = prev ? next.at - prev.at : 0;
  const before = new Map(prev?.list.map((p) => [`${p.key}#${p.pid}`, p.cpuMs]) ?? []);
  return next.list.map((p) => {
    const was = before.get(`${p.key}#${p.pid}`);
    if (span <= 0 || was === undefined || p.cpuMs === undefined || p.cpuMs < was) return { ...p };
    return { ...p, cpuPercent: Math.round(((p.cpuMs - was) / span) * 1000) / 10 };
  });
}

const ORDER: readonly ProcessKind[] = ["core", "agent", "mcp", "plugin"];

/** 按种类分组（本体、agent、MCP、插件），组里在跑的在前、再按名字 */
export function groupProcesses(rows: ProcessRow[]): { kind: ProcessKind; rows: ProcessRow[] }[] {
  return ORDER.map((kind) => ({
    kind,
    rows: rows
      .filter((r) => r.kind === kind)
      .sort((a, b) => Number(a.state === "exited") - Number(b.state === "exited") || a.key.localeCompare(b.key)),
  })).filter((g) => g.rows.length > 0);
}
