import assert from "node:assert/strict";
import { test } from "node:test";
import type { DockGroupSnapshot } from "./panel-close.ts";
import {
  canPinPanel,
  computeCloseTargets,
  computePinOrder,
  getTabMenuState,
  pickSurvivingPanel,
  pinnedEdgePanelId,
  planTabMoves,
  reconcileGroupOrder,
} from "./panel-tabs.ts";
import { MENU_PANEL } from "./panels.ts";

const menuGroup: DockGroupSnapshot = { id: "g-menu", panels: [MENU_PANEL], activePanel: MENU_PANEL };

/** 按 dockview TabStrip.move 语义（先摘出再插到 index）重放移动步骤 */
function applyMoves(initial: readonly string[], steps: readonly { panelId: string; index: number }[]): string[] {
  const arr = [...initial];
  for (const step of steps) {
    const from = arr.indexOf(step.panelId);
    assert.ok(from >= 0, `移动步骤引用了不存在的面板 ${step.panelId}`);
    arr.splice(from, 1);
    arr.splice(step.index, 0, step.panelId);
  }
  return arr;
}

test("除菜单外的所有内容面板（首页、对话、对话管理、插件面板）都允许置顶", () => {
  assert.equal(canPinPanel(MENU_PANEL), false);
  assert.equal(canPinPanel("home"), true);
  assert.equal(canPinPanel("sessions"), true);
  assert.equal(canPinPanel("chat:s1"), true);
  assert.equal(canPinPanel("plugin:demo:view"), true);
});

test("关闭左侧 / 右侧 / 其他 / 全部：严格限定在当前组、不跨组，跳过置顶页签", () => {
  const main: DockGroupSnapshot = {
    id: "g-main",
    panels: ["home", "chat:1", "chat:2", "chat:3", "chat:4"],
    activePanel: "chat:2",
  };
  const side: DockGroupSnapshot = { id: "g-side", panels: ["chat:5"], activePanel: "chat:5" };
  const groups = [menuGroup, main, side];
  const pinned = new Set(["home"]);

  // 右键第 3 个（chat:2）
  assert.deepEqual(computeCloseTargets("left", main, "chat:2", groups, pinned), ["chat:1"], "左侧跳过置顶的 home");
  assert.deepEqual(computeCloseTargets("right", main, "chat:2", groups, pinned), ["chat:3", "chat:4"]);
  assert.deepEqual(computeCloseTargets("others", main, "chat:2", groups, pinned), ["chat:1", "chat:3", "chat:4"]);
  assert.deepEqual(computeCloseTargets("all", main, "chat:2", groups, pinned), [
    "chat:1",
    "chat:2",
    "chat:3",
    "chat:4",
  ]);
  assert.deepEqual(computeCloseTargets("self", main, "chat:2", groups, pinned), ["chat:2"]);

  // 右键置顶页签本身：「关闭」置灰（返回空），「关闭左侧」为空，「关闭其他」关闭其余未置顶项
  assert.deepEqual(computeCloseTargets("self", main, "home", groups, pinned), []);
  assert.deepEqual(computeCloseTargets("left", main, "home", groups, pinned), []);
  assert.deepEqual(computeCloseTargets("others", main, "home", groups, pinned), [
    "chat:1",
    "chat:2",
    "chat:3",
    "chat:4",
  ]);
  // 旁边的分组不受影响
  assert.deepEqual(computeCloseTargets("all", side, "chat:5", groups, pinned), ["chat:5"]);
});

test("关闭全部时保底留住整窗最后一个内容面板（优先留首页，其次右键目标）", () => {
  const withHome: DockGroupSnapshot = {
    id: "g-main",
    panels: ["home", "chat:1", "chat:2"],
    activePanel: "chat:2",
  };
  assert.deepEqual(
    computeCloseTargets("all", withHome, "chat:1", [menuGroup, withHome], new Set()),
    ["chat:1", "chat:2"],
    "全未置顶且只有这一组时，保底留下 home",
  );

  const chatsOnly: DockGroupSnapshot = {
    id: "g-chats",
    panels: ["chat:1", "chat:2", "chat:3"],
    activePanel: "chat:3",
  };
  assert.deepEqual(
    computeCloseTargets("all", chatsOnly, "chat:2", [menuGroup, chatsOnly], new Set()),
    ["chat:1", "chat:3"],
    "组里没有 home 时保底留下右键目标 chat:2",
  );

  // 只要还有另一个内容组存在，本组未置顶页签可以全部关闭
  const otherGroup: DockGroupSnapshot = { id: "g-other", panels: ["home"], activePanel: "home" };
  assert.deepEqual(computeCloseTargets("all", chatsOnly, "chat:2", [menuGroup, otherGroup, chatsOnly], new Set()), [
    "chat:1",
    "chat:2",
    "chat:3",
  ]);

  // 组里有置顶页签时，其余未置顶页签可以全部关闭（置顶页签自然充当最后一块）
  assert.deepEqual(computeCloseTargets("all", chatsOnly, "chat:2", [menuGroup, chatsOnly], new Set(["chat:1"])), [
    "chat:2",
    "chat:3",
  ]);

  // 整窗只剩最后一个内容面板：全部关闭动作均为空
  const solo: DockGroupSnapshot = { id: "g-solo", panels: ["home"], activePanel: "home" };
  for (const kind of ["self", "left", "right", "others", "all"] as const) {
    assert.deepEqual(computeCloseTargets(kind, solo, "home", [menuGroup, solo], new Set()), []);
  }
});

test("getTabMenuState 汇总置顶、重命名（仅对话）、右边分栏（组内多于 1 个）和关闭名单", () => {
  const multi: DockGroupSnapshot = { id: "g-1", panels: ["home", "chat:a", "plugin:p:m"], activePanel: "chat:a" };
  const groups = [menuGroup, multi];

  const onChat = getTabMenuState(multi, "chat:a", groups, new Set(["home"]));
  assert.equal(onChat.pinned, false);
  assert.equal(onChat.canPin, true);
  assert.equal(onChat.canRename, true);
  assert.equal(onChat.canSplitRight, true);
  assert.deepEqual(onChat.closeLeft, [], "左边只有置顶的 home，没有可关项");
  assert.deepEqual(onChat.closeRight, ["plugin:p:m"]);

  const onHome = getTabMenuState(multi, "home", groups, new Set(["home"]));
  assert.equal(onHome.pinned, true);
  assert.equal(onHome.canRename, false, "首页不能重命名");
  assert.deepEqual(onHome.closeSelf, [], "置顶页签的关闭项置灰");

  const onPlugin = getTabMenuState(multi, "plugin:p:m", groups, new Set());
  assert.equal(onPlugin.canPin, true, "插件面板允许置顶");
  assert.equal(onPlugin.canRename, false, "插件面板不能重命名");

  const solo: DockGroupSnapshot = { id: "g-solo", panels: ["chat:a"], activePanel: "chat:a" };
  const onSolo = getTabMenuState(solo, "chat:a", [menuGroup, solo], new Set());
  assert.equal(onSolo.canSplitRight, false, "组里只有 1 个页签时不能再往右边分栏");
  assert.equal(onSolo.canRename, true);
});

test("computePinOrder：后置顶的排在已置顶后面，取消置顶退到未置顶最前面", () => {
  // 首次置顶：排到最左
  assert.deepEqual(computePinOrder(["home", "c1", "c2", "c3"], "c2", new Set()), ["c2", "home", "c1", "c3"]);
  // 已有置顶 c2，再置顶 c3：排在 c2 后面、未置顶前面
  assert.deepEqual(computePinOrder(["c2", "home", "c1", "c3"], "c3", new Set(["c2"])), ["c2", "c3", "home", "c1"]);
  // 取消置顶 c2（后面还有置顶 c3）：c2 退到剩余置顶 c3 的后面、未置顶的前面
  assert.deepEqual(computePinOrder(["c2", "c3", "home", "c1"], "c2", new Set(["c2", "c3"])), [
    "c3",
    "c2",
    "home",
    "c1",
  ]);
  // 取消置顶最后一个置顶 c3：顺序不变（已在未置顶开头）
  assert.deepEqual(computePinOrder(["c2", "c3", "home", "c1"], "c3", new Set(["c2", "c3"])), [
    "c2",
    "c3",
    "home",
    "c1",
  ]);
  // 不在组里的面板原样返回
  assert.deepEqual(computePinOrder(["a", "b"], "missing", new Set()), ["a", "b"]);
});

test("reconcileGroupOrder：置顶区内可自由换位，跨边界拖动纠回原分区且保留区内顺序", () => {
  const pinned = new Set(["p1", "p2"]);

  // 置顶区内互换顺序：已合规，原样保留
  assert.deepEqual(reconcileGroupOrder(["p2", "p1", "u1", "u2"], pinned), ["p2", "p1", "u1", "u2"]);
  // 置顶页签 p1 被拖到未置顶区末尾：拉回置顶区末尾（紧跟 p2）
  assert.deepEqual(reconcileGroupOrder(["p2", "u1", "u2", "p1"], pinned), ["p2", "p1", "u1", "u2"]);
  // 未置顶页签 u2 被拖到最左边（置顶区前）：推回未置顶区开头
  assert.deepEqual(reconcileGroupOrder(["u2", "p1", "p2", "u1"], pinned), ["p1", "p2", "u2", "u1"]);
  // 未置顶页签 u2 插到两个置顶页签中间：推回未置顶区开头
  assert.deepEqual(reconcileGroupOrder(["p1", "u2", "p2", "u1"], pinned), ["p1", "p2", "u2", "u1"]);
});

test("planTabMoves：已一致返回空；各种错位都用最少移动步数准确收敛到目标顺序", () => {
  assert.deepEqual(planTabMoves(["a", "b", "c"], ["a", "b", "c"]), []);

  const cases: Array<[string[], string[], number]> = [
    [["p1", "u1", "u2", "p2", "u3"], ["p1", "p2", "u1", "u2", "u3"], 1],
    [["u2", "p1", "p2", "u1"], ["p1", "p2", "u2", "u1"], 1],
    [["x", "y", "a", "b"], ["a", "b", "x", "y"], 2],
    [["a", "b", "c", "d"], ["d", "c", "b", "a"], 3],
    [["p1", "u1", "p2", "u2", "p3"], ["p1", "p2", "p3", "u1", "u2"], 2],
  ];
  for (const [current, desired, maxSteps] of cases) {
    const steps = planTabMoves(current, desired);
    assert.ok(steps.length <= maxSteps, `${current.join(",")} → ${desired.join(",")} 步数过多：${steps.length}`);
    assert.deepEqual(applyMoves(current, steps), desired);
  }
});

test("pickSurvivingPanel：批量关闭前优先保持当前激活，否则切到存活目标或首个存活项", () => {
  const group: DockGroupSnapshot = { id: "g", panels: ["p1", "u1", "u2", "u3"], activePanel: "u3" };
  // 当前激活 u3 将被关，目标 u1 存活 → 先切到 u1
  assert.equal(pickSurvivingPanel(group, new Set(["u2", "u3"]), "u1"), "u1");
  // 当前激活 u1 已经存活 → 返回 undefined，不用多切一次
  assert.equal(pickSurvivingPanel({ ...group, activePanel: "u1" }, new Set(["u2", "u3"]), "u1"), undefined);
  // 当前激活和目标都被关 → 切到第一个存活项 p1
  assert.equal(pickSurvivingPanel(group, new Set(["u1", "u2", "u3"]), "u2"), "p1");
  // 整组都关 → undefined
  assert.equal(pickSurvivingPanel(group, new Set(["p1", "u1", "u2", "u3"]), "u2"), undefined);
});

test("pinnedEdgePanelId：只在同时存在置顶与未置顶页签时返回最后一个置顶页签", () => {
  assert.equal(pinnedEdgePanelId(["p1", "p2", "u1"], new Set(["p1", "p2"])), "p2");
  assert.equal(pinnedEdgePanelId(["p1", "p2"], new Set(["p1", "p2"])), undefined, "全置顶时不画分隔线");
  assert.equal(pinnedEdgePanelId(["u1", "u2"], new Set()), undefined, "无置顶时不画分隔线");
  assert.equal(pinnedEdgePanelId(["p1"], new Set(["p1"])), undefined, "仅 1 个置顶时不画分隔线");
});
