import type { StagedPlugin } from "../../../../server/src/contract/plugins/info.ts";

export interface StagedUpgradeDiff {
  moreAsked: boolean;
  addedHosts: ReadonlySet<string>;
  addedMedia: boolean;
  addedPet: boolean;
  addedSystemMonitor: boolean;
  addedTools: boolean;
  addedWorkspace: ReadonlySet<"files" | "git">;
  changedMcp: ReadonlySet<string>;
  removedMcp: readonly string[];
}

/** 拆出更新审批卡里「新增/改动」的项，直接标在原有行或 MCP 卡片上，不另起重复行。 */
export function stagedUpgradeDiff(staged: StagedPlugin): StagedUpgradeDiff {
  const up = staged.upgrade;
  if (!up) {
    return {
      moreAsked: false,
      addedHosts: new Set(),
      addedMedia: false,
      addedPet: false,
      addedSystemMonitor: false,
      addedTools: false,
      addedWorkspace: new Set(),
      changedMcp: new Set(),
      removedMcp: [],
    };
  }
  const mcpIds = new Set(staged.manifest.mcp.map((e) => e.id));
  const changedList = up.mcpChanged ?? [];
  const changedMcp = new Set(changedList);
  const removedMcp = changedList.filter((id) => !mcpIds.has(id));
  const addedHosts = new Set(up.addedHosts);
  const addedMedia = up.addedMedia;
  const addedPet = Boolean(up.addedPet);
  const addedSystemMonitor = Boolean(up.addedSystemMonitor);
  const addedTools = Boolean(up.addedTools);
  const addedWorkspace = new Set(up.addedWorkspace ?? []);
  const moreAsked =
    addedHosts.size > 0 ||
    addedMedia ||
    addedPet ||
    addedSystemMonitor ||
    addedTools ||
    addedWorkspace.size > 0 ||
    changedMcp.size > 0 ||
    up.addedContext === true ||
    (up.addedFreeTools?.length ?? 0) > 0 ||
    up.grewDataQuota !== undefined;
  return {
    moreAsked,
    addedHosts,
    addedMedia,
    addedPet,
    addedSystemMonitor,
    addedTools,
    addedWorkspace,
    changedMcp,
    removedMcp,
  };
}
