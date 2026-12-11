import type { StagedPlugin } from "../../../../server/src/contract/plugins/info.ts";

export interface StagedUpgradeDiff {
  moreAsked: boolean;
  addedTools: boolean;
  changedMcp: ReadonlySet<string>;
  removedMcp: readonly string[];
}

/** 拆出更新审批卡里「新增/改动」的项，直接标在原有行或 MCP 卡片上，不另起重复行。 */
export function stagedUpgradeDiff(staged: StagedPlugin): StagedUpgradeDiff {
  const up = staged.upgrade;
  if (!up) {
    return {
      moreAsked: false,
      addedTools: false,
      changedMcp: new Set(),
      removedMcp: [],
    };
  }
  const mcpIds = new Set(staged.manifest.mcp.map((e) => e.id));
  const changedList = up.mcpChanged ?? [];
  const changedMcp = new Set(changedList);
  const removedMcp = changedList.filter((id) => !mcpIds.has(id));
  const addedTools = Boolean(up.addedTools);
  const moreAsked =
    addedTools ||
    changedMcp.size > 0 ||
    up.addedContext === true ||
    (up.addedFreeTools?.length ?? 0) > 0 ||
    up.grewDataQuota !== undefined;
  return {
    moreAsked,
    addedTools,
    changedMcp,
    removedMcp,
  };
}
