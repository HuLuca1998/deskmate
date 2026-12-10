import type { PluginInfo, StagedPlugin } from "../../../server/src/contract/plugins/info.ts";

/**
 * 一键更新已装插件（product.md 第 103 条）的判定和编排，不碰界面：
 * - 新版本没多要任何东西：直接装，不再弹审批卡；
 * - 多要了地址、媒体、宠物、系统资源、工具、工作区、开场带入、免问工具、数据配额，或者改了 MCP 命令：留给主人在审批卡上点头（第 101 条）；
 * - 拉下来发现和装着的是同一个提交：算已是最新，不装。
 */

/** 这次更新有没有多要东西，要不要主人再点头 */
export function upgradeNeedsReview(staged: StagedPlugin): boolean {
  const u = staged.upgrade;
  // 不是更新（没装过）一律要看审批卡
  if (!u) return true;
  return (
    u.addedHosts.length > 0 ||
    u.addedMedia ||
    u.addedPet === true ||
    u.addedSystemMonitor === true ||
    u.addedTools ||
    (u.addedWorkspace?.length ?? 0) > 0 ||
    u.mcpChanged.length > 0 ||
    u.addedContext === true ||
    (u.addedFreeTools?.length ?? 0) > 0 ||
    u.grewDataQuota !== undefined
  );
}

export type UpdateOutcome =
  | { id: string; kind: "installed"; list: PluginInfo[] }
  | { id: string; kind: "latest" }
  | { id: string; kind: "review"; staged: StagedPlugin }
  | { id: string; kind: "failed"; error: unknown };

export interface UpdateDeps {
  upgrade(id: string): Promise<StagedPlugin>;
  install(token: string): Promise<PluginInfo[]>;
  /** 装着的提交：拉下来的一样就不装 */
  installedCommit(id: string): string | undefined;
}

/** 更新一个：拉下来检查 → 同一个提交算最新 → 多要了东西留给主人 → 否则直接装 */
export async function updateOne(id: string, deps: UpdateDeps): Promise<UpdateOutcome> {
  try {
    const staged = await deps.upgrade(id);
    if (staged.commit === deps.installedCommit(id)) return { id, kind: "latest" };
    if (upgradeNeedsReview(staged)) return { id, kind: "review", staged };
    return { id, kind: "installed", list: await deps.install(staged.token) };
  } catch (error) {
    return { id, kind: "failed", error };
  }
}

/**
 * 一个接一个更新（不并发：每个都要起停插件进程，挤在一起没好处）；
 * 一个失败不影响后面的，结果按传进来的顺序回。
 */
export async function updateMany(ids: readonly string[], deps: UpdateDeps): Promise<UpdateOutcome[]> {
  const out: UpdateOutcome[] = [];
  for (const id of ids) out.push(await updateOne(id, deps));
  return out;
}
