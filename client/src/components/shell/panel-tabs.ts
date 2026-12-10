import { isChatPanelId } from "../../panels/chat/chat-panels.ts";
import { countContentPanels, type DockGroupSnapshot, isContentPanel } from "./panel-close.ts";

/**
 * 页签右键菜单与置顶的纯规则（不碰 DOM、不引 React、不碰 dockview 实例，有单元测试）：
 * - 决定「关闭 / 关闭左侧 / 关闭右侧 / 关闭其他 / 关闭全部」具体会关掉哪些面板；
 * - 决定置顶、取消置顶后的分组排序，以及拖动完成后的分区纠偏与最少移动步骤；
 * - 决定批量关闭前要切到哪一个存活页签，避免 dockview 在循环关闭途中白挂载即将关掉的面板。
 */

/** 右键菜单里的关闭动作种类 */
export type TabCloseKind = "self" | "left" | "right" | "others" | "all";

/** 单个页签右键菜单里各项的可用性与关闭目标（组件直接照着画，不写判断） */
export interface TabMenuState {
  pinned: boolean;
  canPin: boolean;
  canRename: boolean;
  canSplitRight: boolean;
  closeSelf: readonly string[];
  closeLeft: readonly string[];
  closeRight: readonly string[];
  closeOthers: readonly string[];
  closeAll: readonly string[];
}

/** 单次同组移动指令：把 panelId 移到目标最终下标（与 dockview TabStrip.move 语义一致） */
export interface TabMoveStep {
  panelId: string;
  index: number;
}

const HOME_PANEL = "home";

/** 除菜单面板之外的所有内容面板（首页、对话、对话管理、插件面板）都可以置顶 */
export function canPinPanel(panelId: string): boolean {
  return isContentPanel(panelId);
}

/**
 * 批量关闭候选列表不能把整窗最后一个内容面板也关掉（product.md 第 59、122 条）：
 * 当候选数量达到整窗内容面板总数时，保底留一个——优先留首页，其次右键目标，其次当前激活页签，否则留第一个候选。
 */
function keepLastContentPanel(
  candidates: readonly string[],
  group: DockGroupSnapshot,
  targetId: string,
  totalContent: number,
): string[] {
  if (totalContent <= 1 || candidates.length === 0) return [];
  if (candidates.length < totalContent) return [...candidates];

  const preferred = [HOME_PANEL, targetId, group.activePanel, candidates[0]];
  const keep = preferred.find((id): id is string => id !== undefined && candidates.includes(id));
  return keep === undefined ? candidates.slice(1) : candidates.filter((id) => id !== keep);
}

/**
 * 计算某个关闭动作在当前分组里会关掉哪些面板（严格限定在 group 内、不跨组）：
 * - 菜单面板和已置顶面板永远不会被列入关闭名单（对置顶页签点「关闭」返回空数组 → 菜单项置灰）；
 * - 整窗内容面板永远至少保留 1 个。
 */
export function computeCloseTargets(
  kind: TabCloseKind,
  group: DockGroupSnapshot,
  targetId: string,
  groups: readonly DockGroupSnapshot[],
  pinned: ReadonlySet<string>,
): string[] {
  const targetIndex = group.panels.indexOf(targetId);
  if (targetIndex < 0) return [];

  const closable = (id: string) => isContentPanel(id) && !pinned.has(id);
  let candidates: string[];
  switch (kind) {
    case "self":
      candidates = closable(targetId) ? [targetId] : [];
      break;
    case "left":
      candidates = group.panels.slice(0, targetIndex).filter(closable);
      break;
    case "right":
      candidates = group.panels.slice(targetIndex + 1).filter(closable);
      break;
    case "others":
      candidates = group.panels.filter((id) => id !== targetId && closable(id));
      break;
    case "all":
      candidates = group.panels.filter(closable);
      break;
  }

  return keepLastContentPanel(candidates, group, targetId, countContentPanels(groups));
}

/** 一次算出页签右键菜单所需的全部状态 */
export function getTabMenuState(
  group: DockGroupSnapshot,
  targetId: string,
  groups: readonly DockGroupSnapshot[],
  pinned: ReadonlySet<string>,
): TabMenuState {
  const inGroup = group.panels.includes(targetId);
  const canPin = inGroup && canPinPanel(targetId);
  return {
    pinned: canPin && pinned.has(targetId),
    canPin,
    canRename: inGroup && isChatPanelId(targetId),
    canSplitRight: inGroup && isContentPanel(targetId) && group.panels.length > 1,
    closeSelf: computeCloseTargets("self", group, targetId, groups, pinned),
    closeLeft: computeCloseTargets("left", group, targetId, groups, pinned),
    closeRight: computeCloseTargets("right", group, targetId, groups, pinned),
    closeOthers: computeCloseTargets("others", group, targetId, groups, pinned),
    closeAll: computeCloseTargets("all", group, targetId, groups, pinned),
  };
}

/**
 * 置顶或取消置顶后的分组顺序（product.md 第 122 条）：
 * - 置顶：排到现有置顶区的末尾（后置顶的排在已置顶的后面），其余页签相对顺序不变；
 * - 取消置顶：离开置顶区，排到未置顶区的最前面（紧跟在剩余置顶页签后面），最小位移、不跳远。
 * 两种操作都把 panelId 放到「其余置顶项」和「其余未置顶项」的交界处，区别仅在于边界落在它右侧还是左侧。
 */
export function computePinOrder(panels: readonly string[], panelId: string, pinned: ReadonlySet<string>): string[] {
  if (!panels.includes(panelId)) return [...panels];
  const otherPinned: string[] = [];
  const otherUnpinned: string[] = [];
  for (const id of panels) {
    if (id === panelId) continue;
    if (pinned.has(id)) otherPinned.push(id);
    else otherUnpinned.push(id);
  }
  return [...otherPinned, panelId, ...otherUnpinned];
}

/**
 * 拖动或恢复版面后的分区纠偏（稳定分区）：
 * 所有置顶页签永远连续排在最左 `[0..k-1]`，未置顶页签排在 `[k..n-1]`，
 * 各自区内保留拖动后的相对顺序。
 * - 置顶页签在置顶区内互换 → 已合规，顺序不变；
 * - 置顶页签拖出到未置顶区 → 拉回置顶区末尾；
 * - 未置顶页签拖进置顶区 → 推回未置顶区开头。
 */
export function reconcileGroupOrder(panels: readonly string[], pinned: ReadonlySet<string>): string[] {
  const left: string[] = [];
  const right: string[] = [];
  for (const id of panels) {
    if (pinned.has(id)) left.push(id);
    else right.push(id);
  }
  return [...left, ...right];
}

/** 计算两个同元素排列的最长公共子序列（用于把同组纠偏收敛到最少 moveTo 次数） */
function longestCommonSubsequence(a: readonly string[], b: readonly string[]): Set<string> {
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    const row = dp[i];
    const nextRow = dp[i + 1];
    if (!row || !nextRow) continue;
    for (let j = m - 1; j >= 0; j--) {
      row[j] = a[i] === b[j] ? (nextRow[j + 1] ?? 0) + 1 : Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
    }
  }
  const kept = new Set<string>();
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      const id = a[i];
      if (id !== undefined) kept.add(id);
      i++;
      j++;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      i++;
    } else {
      j++;
    }
  }
  return kept;
}

/**
 * 把 current 排列变成 desired 排列所需的最少移动步骤（每一步按「先摘出再插到 index」语义执行）。
 * 顺序已一致时返回空数组，避免任何多余的 dockview 改动。
 */
export function planTabMoves(current: readonly string[], desired: readonly string[]): TabMoveStep[] {
  if (current.length !== desired.length) return [];
  if (current.every((id, idx) => id === desired[idx])) return [];

  const kept = longestCommonSubsequence(current, desired);
  const working = [...current];
  const steps: TabMoveStep[] = [];

  for (let i = 0; i < desired.length; i++) {
    const id = desired[i];
    if (id === undefined || kept.has(id)) continue;
    const from = working.indexOf(id);
    if (from < 0) return [];
    working.splice(from, 1);
    const prev = i > 0 ? desired[i - 1] : undefined;
    const to = prev === undefined ? 0 : working.indexOf(prev) + 1;
    working.splice(to, 0, id);
    if (from !== to) steps.push({ panelId: id, index: to });
  }
  return steps;
}

/**
 * 批量关闭前挑出应该先激活的存活页签：
 * 如果当前激活页签不在关闭名单里，返回 undefined（无需切换）；
 * 否则优先切到右键目标页签（若它存活），再回退到组里第一个存活页签；整组都关掉时返回 undefined。
 */
export function pickSurvivingPanel(
  group: DockGroupSnapshot,
  closingIds: ReadonlySet<string>,
  targetId: string,
): string | undefined {
  if (group.activePanel && !closingIds.has(group.activePanel)) return undefined;
  if (group.panels.includes(targetId) && !closingIds.has(targetId)) return targetId;
  return group.panels.find((id) => !closingIds.has(id));
}

/**
 * 返回需要画「置顶区 / 未置顶区」细分隔线的那一个页签 id：
 * 只有组里同时存在置顶页签和未置顶页签时，返回最后一个置顶页签的 id；否则返回 undefined。
 */
export function pinnedEdgePanelId(panels: readonly string[], pinned: ReadonlySet<string>): string | undefined {
  let lastPinned: string | undefined;
  let hasUnpinned = false;
  for (const id of panels) {
    if (pinned.has(id)) lastPinned = id;
    else hasUnpinned = true;
  }
  return lastPinned && hasUnpinned ? lastPinned : undefined;
}
