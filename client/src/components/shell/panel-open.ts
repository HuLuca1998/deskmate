import { type DockGroupSnapshot, isContentGroup, isContentPanel, pickTargetContentGroup } from "./panel-close.ts";

/**
 * 无页签外壳下的面板切换、缓存淘汰与侧栏拖放分栏规则（product.md 第 141 条，纯函数、有测试）：
 * - 侧栏点一下：已开着的切过去；没开的放进当前激活的内容组里并亮起，换走的面板留在组里作缓存；
 * - 每组最多留 8 个面板，超了按最久没看的关掉（对话本身在服务端存盘，再点会读回来）；
 * - 侧栏拖到某组中间 → 换成那一页（同样受 8 个上限约束）；拖到四条边 → 在那一侧分出一栏。
 */

/** 每个分组最多保留的缓存面板数 */
export const MAX_GROUP_PANELS = 8;

export type DropPosition = "left" | "right" | "top" | "bottom" | "center";
export type SplitDirection = "left" | "right" | "above" | "below";

export interface PanelOpenInput {
  panelId: string;
  groups: readonly DockGroupSnapshot[];
  activeGroupId?: string;
  lastContentPanelId?: string;
  /** 每个面板最近一次被看到时的单调序号（越大越新；没记过的视作 0） */
  lastViewed: ReadonlyMap<string, number>;
  limit?: number;
}

export type PanelOpenPlan =
  | { kind: "noop" }
  | { kind: "activate"; panelId: string; groupId: string }
  | { kind: "add-within"; panelId: string; targetGroupId: string; referencePanelId: string; evict: string[] }
  | { kind: "add-right-of-menu"; panelId: string };

export interface PanelDropInput {
  panelId: string;
  targetGroupId: string;
  position: DropPosition;
  groups: readonly DockGroupSnapshot[];
  lastViewed: ReadonlyMap<string, number>;
  limit?: number;
}

export type PanelDropPlan =
  | { kind: "noop" }
  | { kind: "activate"; panelId: string; groupId: string }
  | { kind: "add-within"; panelId: string; targetGroupId: string; referencePanelId: string; evict: string[] }
  | { kind: "move-within"; panelId: string; targetGroupId: string; evict: string[] }
  | { kind: "add-split"; panelId: string; targetGroupId: string; direction: SplitDirection }
  | { kind: "move-split"; panelId: string; targetGroupId: string; position: Exclude<DropPosition, "center"> };

/** dockview 落点方位 → addPanel 的方向 */
export function dropPositionToDirection(position: Exclude<DropPosition, "center">): SplitDirection {
  switch (position) {
    case "top":
      return "above";
    case "bottom":
      return "below";
    case "left":
      return "left";
    case "right":
      return "right";
  }
}

/**
 * 计算某组在保留 `keepId` 后超出上限需要淘汰哪些最久没看的面板：
 * - `keepId` 永远不会被淘汰（哪怕它还没加进 `panels`，也算在总数里）；
 * - 按 `lastViewed` 从小到大挑（越久没看越先关），同分按原数组顺序（越早进来越先关）；
 * - 不足或恰好达到上限时返回空数组。
 */
export function selectEvictions(
  panels: readonly string[],
  keepId: string,
  lastViewed: ReadonlyMap<string, number>,
  limit = MAX_GROUP_PANELS,
): string[] {
  const cap = Math.max(1, limit);
  const content = panels.filter(isContentPanel);
  const total = content.includes(keepId) ? content.length : content.length + 1;
  const excess = total - cap;
  if (excess <= 0) return [];

  const candidates = content
    .map((id, index) => ({ id, index, viewed: lastViewed.get(id) ?? 0 }))
    .filter((entry) => entry.id !== keepId)
    .sort((a, b) => a.viewed - b.viewed || a.index - b.index);

  return candidates.slice(0, excess).map((entry) => entry.id);
}

/** 挑一个组内留在原处（不会被本次淘汰）的参考面板，给 addPanel(direction: "within") 做锚点 */
function pickReferencePanel(group: DockGroupSnapshot, evict: readonly string[]): string {
  const evictSet = new Set(evict);
  if (group.activePanel && isContentPanel(group.activePanel) && !evictSet.has(group.activePanel)) {
    return group.activePanel;
  }
  const surviving = group.panels.find((id) => isContentPanel(id) && !evictSet.has(id));
  return surviving ?? (group.panels.find(isContentPanel) as string);
}

/** 侧栏点一下（或外部代码打开一个面板）后该怎么动版面 */
export function planPanelOpen(input: PanelOpenInput): PanelOpenPlan {
  const { panelId, groups, activeGroupId, lastContentPanelId, lastViewed, limit = MAX_GROUP_PANELS } = input;
  if (!isContentPanel(panelId)) return { kind: "noop" };

  const existing = groups.find((group) => isContentGroup(group) && group.panels.includes(panelId));
  if (existing) return { kind: "activate", panelId, groupId: existing.id };

  const target = pickTargetContentGroup({ groups, activeGroupId, lastContentPanelId });
  if (!target) return { kind: "add-right-of-menu", panelId };

  const evict = selectEvictions(target.panels, panelId, lastViewed, limit);
  return {
    kind: "add-within",
    panelId,
    targetGroupId: target.id,
    referencePanelId: pickReferencePanel(target, evict),
    evict,
  };
}

/** 把侧栏里的一项拖到某一组的中间或边上时，该怎么动版面 */
export function planPanelDrop(input: PanelDropInput): PanelDropPlan {
  const { panelId, targetGroupId, position, groups, lastViewed, limit = MAX_GROUP_PANELS } = input;
  if (!isContentPanel(panelId)) return { kind: "noop" };

  const target = groups.find((group) => group.id === targetGroupId);
  if (!target || !isContentGroup(target)) return { kind: "noop" };

  const existing = groups.find((group) => isContentGroup(group) && group.panels.includes(panelId));

  if (position === "center") {
    if (existing?.id === target.id) return { kind: "activate", panelId, groupId: target.id };
    const evict = selectEvictions(target.panels, panelId, lastViewed, limit);
    if (existing) {
      return { kind: "move-within", panelId, targetGroupId: target.id, evict };
    }
    return {
      kind: "add-within",
      panelId,
      targetGroupId: target.id,
      referencePanelId: pickReferencePanel(target, evict),
      evict,
    };
  }

  if (existing) {
    // 这张面板已经单独占着目标组时，不能再对着自己分一栏，直接亮起即可
    if (existing.id === target.id && target.panels.filter(isContentPanel).length <= 1) {
      return { kind: "activate", panelId, groupId: target.id };
    }
    return { kind: "move-split", panelId, targetGroupId: target.id, position };
  }

  return {
    kind: "add-split",
    panelId,
    targetGroupId: target.id,
    direction: dropPositionToDirection(position),
  };
}

/** 侧栏右键「在右边分栏打开」：在当前内容组右侧分出一栏放它 */
export function planSplitRight(input: {
  panelId: string;
  groups: readonly DockGroupSnapshot[];
  activeGroupId?: string;
  lastContentPanelId?: string;
}): PanelDropPlan | { kind: "add-right-of-menu"; panelId: string } {
  const { panelId, groups, activeGroupId, lastContentPanelId } = input;
  if (!isContentPanel(panelId)) return { kind: "noop" };

  const target = pickTargetContentGroup({ groups, activeGroupId, lastContentPanelId });
  if (!target) return { kind: "add-right-of-menu", panelId };

  return planPanelDrop({
    panelId,
    targetGroupId: target.id,
    position: "right",
    groups,
    lastViewed: new Map(),
  });
}
