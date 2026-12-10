import { MENU_PANEL } from "./panels.ts";

/** 单个 dockview 分组的简化快照（纯数据，不碰 DOM 和 dockview 实例） */
export interface DockGroupSnapshot {
  id: string;
  panels: readonly string[];
  activePanel?: string;
}

/** ⌘W 决策所需的输入状态 */
export interface DockCloseState {
  groups: readonly DockGroupSnapshot[];
  /** 当前激活分组 id（dockview 的 activeGroup?.id） */
  activeGroupId?: string;
  /** 最近一次激活过的内容面板 id（焦点停在菜单组时的回退） */
  lastContentPanelId?: string;
  /** 设置对话框是否正开着 */
  settingsOpen?: boolean;
  /** 已置顶的面板 id 集合：置顶页签不响应 ⌘W，也不露关闭叉 */
  pinned?: ReadonlySet<string>;
}

/** ⌘W 的处理结果 */
export type CloseAction =
  | { kind: "close-settings" }
  | { kind: "close-panel"; panelId: string }
  | { kind: "pinned-reject"; panelId: string }
  | { kind: "close-window" };

/** 不是菜单面板的都算内容面板 */
export function isContentPanel(panelId: string): boolean {
  return panelId !== MENU_PANEL;
}

/** 整个客户端里当前有多少个内容面板（不算菜单组） */
export function countContentPanels(groups: readonly DockGroupSnapshot[]): number {
  let count = 0;
  for (const group of groups) {
    for (const id of group.panels) {
      if (isContentPanel(id)) count++;
    }
  }
  return count;
}

/** 是否允许关闭一个内容面板：整窗至少有两个内容面板时才允许 */
export function canCloseContentPanel(groups: readonly DockGroupSnapshot[]): boolean {
  return countContentPanels(groups) > 1;
}

/**
 * 单独一组的标签栏最右端（rightHeaderActionsComponent）要不要露叉（product.md 第 59 条 2026-12-07）：
 * - 组里恰好只有一个面板、且不是菜单组、且未置顶；
 * - 整窗内容面板多于一个（不算菜单组）。
 * 组里有多个页签时右端不出现，叉在各自页签上，全组只露一处叉。
 */
export function shouldShowGroupCloseButton(
  group: DockGroupSnapshot,
  groups: readonly DockGroupSnapshot[],
  pinned?: ReadonlySet<string>,
): boolean {
  const [only] = group.panels;
  if (group.panels.length !== 1 || !only) return false;
  if (!isContentPanel(only)) return false;
  if (pinned?.has(only)) return false;
  return canCloseContentPanel(groups);
}

/**
 * 单个页签上要不要露叉：组里并列多个页签、当前不是菜单、未置顶且整窗有多于一个内容面板时露叉。
 * 与 shouldShowGroupCloseButton 互斥，确保全组只露一处叉。
 */
export function shouldShowTabCloseButton(
  group: DockGroupSnapshot,
  panelId: string,
  groups: readonly DockGroupSnapshot[],
  pinned?: ReadonlySet<string>,
): boolean {
  if (!isContentPanel(panelId)) return false;
  if (pinned?.has(panelId)) return false;
  if (group.panels.length <= 1) return false;
  if (!group.panels.includes(panelId)) return false;
  return canCloseContentPanel(groups);
}

function pickGroupContentPanel(group: DockGroupSnapshot | undefined): string | undefined {
  if (!group) return undefined;
  if (group.activePanel && isContentPanel(group.activePanel) && group.panels.includes(group.activePanel)) {
    return group.activePanel;
  }
  return group.panels.find(isContentPanel);
}

function hasPanel(groups: readonly DockGroupSnapshot[], panelId: string): boolean {
  return groups.some((group) => group.panels.includes(panelId));
}

function pickTargetContentPanel(state: DockCloseState): string | undefined {
  const activeGroup = state.activeGroupId ? state.groups.find((group) => group.id === state.activeGroupId) : undefined;
  const inActiveGroup = pickGroupContentPanel(activeGroup);
  if (inActiveGroup) return inActiveGroup;

  if (
    state.lastContentPanelId &&
    isContentPanel(state.lastContentPanelId) &&
    hasPanel(state.groups, state.lastContentPanelId)
  ) {
    return state.lastContentPanelId;
  }

  for (const group of state.groups) {
    const fallback = pickGroupContentPanel(group);
    if (fallback) return fallback;
  }
  return undefined;
}

/**
 * ⌘W 该关什么（product.md 第 59、122 条）：
 * 1. 设置对话框开着 → 关设置对话框，不关面板；
 * 2. 目标面板已置顶 → 不关闭也不收起窗口，返回 pinned-reject 交由界面轻抖提示；
 * 3. 整窗只剩最后一个内容面板（或 0 个） → 收起客户端窗口（island/closeClient，收回灵动岛）；
 * 4. 否则关当前激活组里亮着的那个内容面板（绝不关菜单组）；
 *    若焦点落在菜单组或无激活组，依次回退到最近的内容面板、第一个内容组里亮着的内容面板。
 */
export function resolveCloseAction(state: DockCloseState): CloseAction {
  if (state.settingsOpen) return { kind: "close-settings" };
  const target = pickTargetContentPanel(state);
  if (target && state.pinned?.has(target)) return { kind: "pinned-reject", panelId: target };
  if (!canCloseContentPanel(state.groups)) return { kind: "close-window" };
  return target ? { kind: "close-panel", panelId: target } : { kind: "close-window" };
}
