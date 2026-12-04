import type {
  EnvironmentView,
  JobRequest,
  ToolCopy,
  ToolGroup,
  ToolId,
  ToolView,
} from "../../../../../server/src/contract/environment.ts";

/** 「环境」页从整份状态推出来的东西（纯函数，测试直接喂数） */

/** 分组的先后：主人最关心的 agent 在前 */
export const GROUP_ORDER: readonly ToolGroup[] = ["agent", "base", "mcp", "feature"];

/** 一份的来源怎么说：npm 装在 nvm 某一版底下的，说出是哪一版 */
export function sourceLabel(copy: ToolCopy): { key: string; params?: Record<string, string> } {
  if (copy.source === "npm" && copy.prefix) {
    const nvm = /\/\.nvm\/versions\/node\/(v[^/]+)$/.exec(copy.prefix);
    if (nvm?.[1]) return { key: "settings:env.source.npmNvm", params: { version: nvm[1] } };
  }
  return { key: `settings:env.source.${copy.source}` };
}

/** 家目录换成 ~（界面只给看，不拿去用） */
export function tilde(p: string, home: string | undefined): string {
  return home && p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p;
}

/** 从路径猜家目录：/Users/<名字> */
export function homeOf(paths: readonly string[]): string | undefined {
  for (const p of paths) {
    const m = /^(\/Users\/[^/]+)\//.exec(p);
    if (m) return m[1];
  }
  return undefined;
}

/** 能更新的每一份（全部更新用） */
export function updates(env: EnvironmentView | undefined): JobRequest[] {
  const out: JobRequest[] = [];
  // 已经在更新的不再算进去：接着点「全部更新」只开剩下的，和正在跑的一起并发
  for (const t of env?.tools ?? [])
    for (const c of t.copies)
      if (c.latest && c.updatable && !updating(env, t.id, c.real))
        out.push({ tool: t.id, action: "update", copy: c.real });
  return out;
}

/** 缺的、能在这里装的 */
export function installable(tool: ToolView): boolean {
  return tool.copies.length === 0 && tool.installable;
}

/** 勾了的几项排成安装请求（已经装上的勾掉不算） */
export function installRequests(env: EnvironmentView | undefined, selected: ReadonlySet<ToolId>): JobRequest[] {
  return (env?.tools ?? [])
    .filter((t) => selected.has(t.id) && installable(t))
    .map((t) => ({ tool: t.id, action: "install" as const }));
}

/** 这一项有没有任务在跑或在排 */
export function busy(env: EnvironmentView | undefined, id: ToolId): boolean {
  return (env?.jobs ?? []).some((j) => j.tool === id && (j.state === "queued" || j.state === "running"));
}

/**
 * 正在更新：给了 copy 只看那一份，不给看这一项的任何一份；id 不给看所有项。
 * 点了更新、确认开始以后，按钮换成转圈直到跑完（2026-12-04 主人：「应该显示转圈图标，不然我以为我刚才点错了」）
 */
export function updating(env: EnvironmentView | undefined, id?: ToolId, copy?: string): boolean {
  return (env?.jobs ?? []).some(
    (j) =>
      j.action === "update" &&
      (j.state === "queued" || j.state === "running") &&
      (!id || j.tool === id) &&
      (!copy || j.copy === copy),
  );
}

/** 左边菜单上的小标记：要留意的项数（缺的 agent + 有新版的） */
export function attention(env: EnvironmentView | undefined): number {
  let n = 0;
  for (const t of env?.tools ?? []) {
    if (t.group === "agent" && t.copies.length === 0) n++;
    else if (t.copies.some((c) => c.latest && c.updatable)) n++;
  }
  return n;
}

/** 这一项当前正在用的那一份；active 没对上时退回第一份 */
export function activeCopyOf(tool: ToolView): ToolCopy | undefined {
  return tool.copies.find((c) => c.real === tool.active) ?? tool.copies[0];
}

/** 这一项里有新版且能原地更新的份数 */
export function updatableCopiesOf(tool: ToolView): ToolCopy[] {
  return tool.copies.filter((c) => Boolean(c.latest && c.updatable));
}

/** 当前能勾选批量装的缺失项（排除已在排队或安装中的） */
export function selectableMissing(env: EnvironmentView | undefined): ToolId[] {
  return (env?.tools ?? []).filter((t) => installable(t) && !busy(env, t.id)).map((t) => t.id);
}

/** 页头总览用的几项计数 */
export interface EnvSummary {
  total: number;
  installed: number;
  missing: number;
  updatableCopies: number;
  activeJobs: number;
}

export function envSummary(env: EnvironmentView | undefined): EnvSummary {
  const tools = env?.tools ?? [];
  let installed = 0;
  let missing = 0;
  let updatableCopies = 0;
  for (const t of tools) {
    if (t.copies.length > 0) installed++;
    else missing++;
    for (const c of t.copies) if (c.latest && c.updatable) updatableCopies++;
  }
  const activeJobs = (env?.jobs ?? []).filter((j) => j.state === "queued" || j.state === "running").length;
  return { total: tools.length, installed, missing, updatableCopies, activeJobs };
}

/** 从任务日志取最后一行非空输出（兼容终端回车覆盖进度行） */
export function lastLogLine(log: string): string {
  const lines = log.split(/[\r\n]+/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]?.trim();
    if (line) return line;
  }
  return "";
}
