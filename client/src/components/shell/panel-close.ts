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
}

/** ⌘W 的处理结果（product.md 第 59、141 条） */
export type CloseAction =
  | { kind: "close-settings" }
  | { kind: "close-group"; groupId: string }
  | { kind: "close-window" };

/** 不是菜单面板的都算内容面板 */
export function isContentPanel(panelId: string): boolean {
  return panelId !== MENU_PANEL;
}

/** 组里至少有一个内容面板才算内容组（菜单组不算） */
export function isContentGroup(group: DockGroupSnapshot): boolean {
  return group.panels.some(isContentPanel);
}

/** 整个客户端里当前有多少个内容分组（不算菜单组） */
export function countContentGroups(groups: readonly DockGroupSnapshot[]): number {
  let count = 0;
  for (const group of groups) {
    if (isContentGroup(group)) count++;
  }
  return count;
}

/** 是否允许关闭一整栏内容分组：整窗至少有两个内容分组时才允许 */
export function canCloseContentGroup(groups: readonly DockGroupSnapshot[]): boolean {
  return countContentGroups(groups) > 1;
}

/**
 * 分组标题栏最右端（rightHeaderActionsComponent）要不要露叉（product.md 第 59、141 条）：
 * 只要这个组是内容组，且整个窗口里不止这一组（有多栏分屏），就露叉关掉这一栏；
 * 只剩最后一组时不给叉，菜单组绝不给叉。
 */
export function shouldShowGroupCloseButton(group: DockGroupSnapshot, groups: readonly DockGroupSnapshot[]): boolean {
  if (!isContentGroup(group)) return false;
  return canCloseContentGroup(groups);
}

/** 挑出当前命中的内容分组：优先激活组，焦点在菜单组时回退到最近的内容面板所在组，再回退到首个内容组 */
export function pickTargetContentGroup(
  state: Pick<DockCloseState, "groups" | "activeGroupId" | "lastContentPanelId">,
): DockGroupSnapshot | undefined {
  const activeGroup = state.activeGroupId ? state.groups.find((group) => group.id === state.activeGroupId) : undefined;
  if (activeGroup && isContentGroup(activeGroup)) return activeGroup;

  if (state.lastContentPanelId && isContentPanel(state.lastContentPanelId)) {
    const lastGroup = state.groups.find(
      (group) => group.panels.includes(state.lastContentPanelId as string) && isContentGroup(group),
    );
    if (lastGroup) return lastGroup;
  }

  return state.groups.find(isContentGroup);
}

/**
 * ⌘W 该关什么（product.md 第 59、141 条）：
 * 1. 设置对话框开着 → 关设置对话框，不关分组或窗口；
 * 2. 整窗只剩最后一个内容分组（或 0 个） → 收起客户端窗口（浏览器里不关最后一个）；
 * 3. 有多个内容分组时 → 关掉当前激活的那一整栏（绝不关菜单组）。
 */
export function resolveCloseAction(state: DockCloseState): CloseAction {
  if (state.settingsOpen) return { kind: "close-settings" };
  if (!canCloseContentGroup(state.groups)) return { kind: "close-window" };
  const target = pickTargetContentGroup(state);
  return target ? { kind: "close-group", groupId: target.id } : { kind: "close-window" };
}
