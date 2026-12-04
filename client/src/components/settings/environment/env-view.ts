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
  for (const t of env?.tools ?? [])
    for (const c of t.copies) if (c.latest && c.updatable) out.push({ tool: t.id, action: "update", copy: c.real });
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

/** 左边菜单上的小标记：要留意的项数（缺的 agent + 有新版的） */
export function attention(env: EnvironmentView | undefined): number {
  let n = 0;
  for (const t of env?.tools ?? []) {
    if (t.group === "agent" && t.copies.length === 0) n++;
    else if (t.copies.some((c) => c.latest && c.updatable)) n++;
  }
  return n;
}
