import type { DockviewApi, DockviewGroupPanel } from "dockview-react";
import { isChatPanelId, isMonitorPanelId } from "../../panels/chat/chat-panels.ts";
import { type DockGroupSnapshot, isContentPanel } from "./panel-close.ts";
import {
  type DropPosition,
  MAX_GROUP_PANELS,
  type PanelDropPlan,
  planPanelDrop,
  planPanelOpen,
  planSplitRight,
  selectEvictions,
} from "./panel-open.ts";
import { MENU_PANEL, panelMeta } from "./panels.ts";

/**
 * 无页签外壳里操作 dockview 版面的动作层（product.md 第 141 条）：
 * 用 WeakMap 按 DockviewApi 实例记下每个面板的最近查看序号和最近激活的内容面板，
 * 侧栏点击、会话列表打开、打开中介、侧栏拖放分栏、右键分栏都走同一套纯规则（panel-open.ts）。
 */

interface DockPanelTracker {
  seq: number;
  viewed: Map<string, number>;
  lastContentPanelId: string | undefined;
}

const trackers = new WeakMap<DockviewApi, DockPanelTracker>();

function getTracker(api: DockviewApi): DockPanelTracker {
  let tracker = trackers.get(api);
  if (!tracker) {
    tracker = { seq: 0, viewed: new Map(), lastContentPanelId: undefined };
    trackers.set(api, tracker);
  }
  return tracker;
}

function snapshotGroupsBasic(api: DockviewApi): DockGroupSnapshot[] {
  return api.groups.map((group) => ({
    id: group.id,
    panels: group.panels.map((panel) => panel.id),
    activePanel: group.activePanel?.id,
  }));
}

/** 恢复版面或重置版面后初始化各面板的查看顺序：隐藏面板在前、各组亮着的面板在后 */
export function seedPanelViews(api: DockviewApi): void {
  const tracker = getTracker(api);
  tracker.viewed.clear();
  tracker.seq = 0;
  tracker.lastContentPanelId = undefined;

  for (const group of api.groups) {
    const activeId = group.activePanel?.id;
    for (const panel of group.panels) {
      if (isContentPanel(panel.id) && panel.id !== activeId) {
        tracker.viewed.set(panel.id, ++tracker.seq);
      }
    }
    if (activeId && isContentPanel(activeId)) {
      tracker.viewed.set(activeId, ++tracker.seq);
    }
  }
  const active = api.activePanel?.id;
  if (active && isContentPanel(active)) {
    tracker.viewed.set(active, ++tracker.seq);
    tracker.lastContentPanelId = active;
  }
}

export function trackPanelView(api: DockviewApi, panelId: string): void {
  if (!isContentPanel(panelId)) return;
  const tracker = getTracker(api);
  tracker.viewed.set(panelId, ++tracker.seq);
  tracker.lastContentPanelId = panelId;
}

export function forgetPanelView(api: DockviewApi, panelId: string): void {
  const tracker = getTracker(api);
  tracker.viewed.delete(panelId);
  if (tracker.lastContentPanelId === panelId) {
    const active = api.activePanel?.id;
    tracker.lastContentPanelId = active && isContentPanel(active) ? active : undefined;
  }
}

export function getLastContentPanelId(api: DockviewApi): string | undefined {
  return getTracker(api).lastContentPanelId;
}

function componentForPanel(id: string): string | undefined {
  if (!isContentPanel(id)) return undefined;
  if (isMonitorPanelId(id)) return "monitor";
  const isChat = isChatPanelId(id);
  const meta = panelMeta(id);
  if (!meta && !isChat) return undefined;
  return isChat ? "chat" : meta?.plugin ? "plugin" : id;
}

function closeEvicted(api: DockviewApi, ids: readonly string[]): void {
  for (const id of ids) {
    api.getPanel(id)?.api.close();
  }
}

/** 合并或拖入后兜底守住每组最多 8 个缓存面板的上限 */
export function enforceGroupCap(
  api: DockviewApi,
  group: DockviewGroupPanel,
  keepId: string,
  limit = MAX_GROUP_PANELS,
): void {
  const tracker = getTracker(api);
  const evict = selectEvictions(
    group.panels.map((p) => p.id),
    keepId,
    tracker.viewed,
    limit,
  );
  closeEvicted(api, evict);
}

/** 打开一个面板：已开着直接切过去；没开就放进当前激活的内容组并亮起，超出 8 个按最久没看关掉 */
export function openPanel(api: DockviewApi, id: string): void {
  const component = componentForPanel(id);
  if (!component) return;
  const tracker = getTracker(api);
  const plan = planPanelOpen({
    panelId: id,
    groups: snapshotGroupsBasic(api),
    activeGroupId: api.activeGroup?.id,
    lastContentPanelId: tracker.lastContentPanelId,
    lastViewed: tracker.viewed,
  });

  switch (plan.kind) {
    case "noop":
      return;
    case "activate":
      api.getPanel(plan.panelId)?.api.setActive();
      trackPanelView(api, plan.panelId);
      return;
    case "add-within":
      api.addPanel({
        id: plan.panelId,
        component,
        title: plan.panelId,
        position: { referencePanel: plan.referencePanelId, direction: "within" },
      });
      trackPanelView(api, plan.panelId);
      closeEvicted(api, plan.evict);
      return;
    case "add-right-of-menu":
      api.addPanel({
        id: plan.panelId,
        component,
        title: plan.panelId,
        position: { referencePanel: MENU_PANEL, direction: "right" },
      });
      trackPanelView(api, plan.panelId);
  }
}

function findGroup(api: DockviewApi, id: string): DockviewGroupPanel | undefined {
  return api.groups.find((group) => group.id === id);
}

function executeDropPlan(
  api: DockviewApi,
  component: string,
  plan: PanelDropPlan | { kind: "add-right-of-menu"; panelId: string },
): void {
  switch (plan.kind) {
    case "noop":
      return;
    case "activate":
      api.getPanel(plan.panelId)?.api.setActive();
      trackPanelView(api, plan.panelId);
      return;
    case "add-within":
      api.addPanel({
        id: plan.panelId,
        component,
        title: plan.panelId,
        position: { referencePanel: plan.referencePanelId, direction: "within" },
      });
      trackPanelView(api, plan.panelId);
      closeEvicted(api, plan.evict);
      return;
    case "move-within": {
      const panel = api.getPanel(plan.panelId);
      const targetGroup = findGroup(api, plan.targetGroupId);
      if (!panel || !targetGroup) return;
      panel.api.moveTo({ group: targetGroup, position: "center" });
      panel.api.setActive();
      trackPanelView(api, plan.panelId);
      closeEvicted(api, plan.evict);
      return;
    }
    case "add-split": {
      const targetGroup = findGroup(api, plan.targetGroupId);
      if (!targetGroup) return;
      api.addPanel({
        id: plan.panelId,
        component,
        title: plan.panelId,
        position: { referenceGroup: targetGroup, direction: plan.direction },
      });
      trackPanelView(api, plan.panelId);
      return;
    }
    case "move-split": {
      const panel = api.getPanel(plan.panelId);
      const targetGroup = findGroup(api, plan.targetGroupId);
      if (!panel || !targetGroup) return;
      panel.api.moveTo({ group: targetGroup, position: plan.position });
      panel.api.setActive();
      trackPanelView(api, plan.panelId);
      return;
    }
    case "add-right-of-menu":
      api.addPanel({
        id: plan.panelId,
        component,
        title: plan.panelId,
        position: { referencePanel: MENU_PANEL, direction: "right" },
      });
      trackPanelView(api, plan.panelId);
  }
}

/** 从侧栏拖到某一组的中间或四条边上时落位 */
export function dropPanel(
  api: DockviewApi,
  panelId: string,
  targetGroup: DockviewGroupPanel,
  position: DropPosition,
): void {
  const component = componentForPanel(panelId);
  if (!component) return;
  const tracker = getTracker(api);
  const plan = planPanelDrop({
    panelId,
    targetGroupId: targetGroup.id,
    position,
    groups: snapshotGroupsBasic(api),
    lastViewed: tracker.viewed,
  });
  executeDropPlan(api, component, plan);
}

/** 侧栏对话右键「在右边分栏打开」 */
export function splitPanelRight(api: DockviewApi, panelId: string): void {
  const component = componentForPanel(panelId);
  if (!component) return;
  const tracker = getTracker(api);
  const plan = planSplitRight({
    panelId,
    groups: snapshotGroupsBasic(api),
    activeGroupId: api.activeGroup?.id,
    lastContentPanelId: tracker.lastContentPanelId,
  });
  executeDropPlan(api, component, plan);
}
