import assert from "node:assert/strict";
import { test } from "node:test";
import type { DockGroupSnapshot } from "./panel-close.ts";
import {
  dropPositionToDirection,
  MAX_GROUP_PANELS,
  planPanelDrop,
  planPanelOpen,
  planSplitRight,
  selectEvictions,
} from "./panel-open.ts";
import { MENU_PANEL } from "./panels.ts";

const menu: DockGroupSnapshot = { id: "g-menu", panels: [MENU_PANEL], activePanel: MENU_PANEL };

test("点侧栏：已经在某组里开着（哪怕是另一组、或藏在缓存里）直接切过去，不新建也不淘汰", () => {
  const left: DockGroupSnapshot = { id: "g-left", panels: ["home", "chat:1"], activePanel: "chat:1" };
  const right: DockGroupSnapshot = { id: "g-right", panels: ["chat:2", "chat:3"], activePanel: "chat:3" };
  const viewed = new Map([
    ["home", 1],
    ["chat:1", 2],
    ["chat:2", 3],
    ["chat:3", 4],
  ]);

  assert.deepEqual(
    planPanelOpen({ panelId: "chat:2", groups: [menu, left, right], activeGroupId: "g-left", lastViewed: viewed }),
    { kind: "activate", panelId: "chat:2", groupId: "g-right" },
  );
  assert.deepEqual(
    planPanelOpen({ panelId: "home", groups: [menu, left, right], activeGroupId: "g-left", lastViewed: viewed }),
    { kind: "activate", panelId: "home", groupId: "g-left" },
  );
  assert.deepEqual(
    planPanelOpen({ panelId: MENU_PANEL, groups: [menu, left], activeGroupId: "g-left", lastViewed: viewed }),
    { kind: "noop" },
  );
});

test("点侧栏：没开的加进当前激活组；焦点在菜单组时回退到最近的内容组，再回退到首个内容组", () => {
  const left: DockGroupSnapshot = { id: "g-left", panels: ["home"], activePanel: "home" };
  const right: DockGroupSnapshot = { id: "g-right", panels: ["chat:1"], activePanel: "chat:1" };
  const viewed = new Map([
    ["home", 1],
    ["chat:1", 2],
  ]);

  // 焦点在右边那组 → 加进右边
  assert.deepEqual(
    planPanelOpen({ panelId: "chat:2", groups: [menu, left, right], activeGroupId: "g-right", lastViewed: viewed }),
    { kind: "add-within", panelId: "chat:2", targetGroupId: "g-right", referencePanelId: "chat:1", evict: [] },
  );
  // 点侧栏时焦点跑到菜单组 → 落回最近看过的 chat:1 所在的 g-right
  assert.deepEqual(
    planPanelOpen({
      panelId: "chat:2",
      groups: [menu, left, right],
      activeGroupId: "g-menu",
      lastContentPanelId: "chat:1",
      lastViewed: viewed,
    }),
    { kind: "add-within", panelId: "chat:2", targetGroupId: "g-right", referencePanelId: "chat:1", evict: [] },
  );
  // 最近面板不存在 → 回退到首个内容组 g-left
  assert.deepEqual(
    planPanelOpen({
      panelId: "chat:2",
      groups: [menu, left, right],
      activeGroupId: "g-menu",
      lastContentPanelId: "chat:gone",
      lastViewed: viewed,
    }),
    { kind: "add-within", panelId: "chat:2", targetGroupId: "g-left", referencePanelId: "home", evict: [] },
  );
  // 一个内容组都不剩 → 放到菜单右边
  assert.deepEqual(planPanelOpen({ panelId: "home", groups: [menu], activeGroupId: "g-menu", lastViewed: viewed }), {
    kind: "add-right-of-menu",
    panelId: "home",
  });
});

test("每组最多留 8 个：第 8 个不淘汰，第 9 个按最久没看的淘汰，且永不淘汰刚要开的面板", () => {
  assert.equal(MAX_GROUP_PANELS, 8);
  const seven = ["home", "c1", "c2", "c3", "c4", "c5", "c6"];
  const eight = [...seven, "c7"];
  const viewed = new Map<string, number>([
    ["home", 50], // 最近看过，虽然排在最前也不该先淘汰
    ["c1", 10],
    ["c2", 5], // 最久没看
    ["c3", 20],
    ["c4", 30],
    ["c5", 40],
    ["c6", 15],
    ["c7", 60],
  ]);

  assert.deepEqual(selectEvictions(seven, "c7", viewed), [], "刚好到 8 个不淘汰");
  assert.deepEqual(selectEvictions(eight, "c8", viewed), ["c2"], "第 9 个淘汰最久没看的 c2");
  // 若旧版面里已经塞了 10 个，一次补齐回 8 个（按最久没看顺次淘汰）
  assert.deepEqual(selectEvictions([...eight, "c8", "c9"], "c10", viewed), ["c8", "c9", "c2"]);
  // 没记录过访问时间的视为 0，同分按原顺序先淘汰排在前面的
  assert.deepEqual(selectEvictions(eight, "c8", new Map([["home", 1]])), ["c1"]);

  // planPanelOpen 选中淘汰的面板不会拿去当 referencePanelId
  const fullGroup: DockGroupSnapshot = { id: "g-main", panels: eight, activePanel: "c7" };
  const plan = planPanelOpen({
    panelId: "c8",
    groups: [menu, fullGroup],
    activeGroupId: "g-main",
    lastViewed: viewed,
  });
  assert.deepEqual(plan, {
    kind: "add-within",
    panelId: "c8",
    targetGroupId: "g-main",
    referencePanelId: "c7",
    evict: ["c2"],
  });
});

test("拖到中间：未开的加进目标组并遵守 8 个上限；在别组开着的移进目标组；已在本组的直接激活", () => {
  const left: DockGroupSnapshot = { id: "g-left", panels: ["home", "c1"], activePanel: "c1" };
  const right: DockGroupSnapshot = { id: "g-right", panels: ["c2", "c3"], activePanel: "c3" };
  const viewed = new Map([
    ["home", 1],
    ["c1", 2],
    ["c2", 3],
    ["c3", 4],
  ]);

  assert.deepEqual(
    planPanelDrop({
      panelId: "home",
      targetGroupId: "g-left",
      position: "center",
      groups: [menu, left, right],
      lastViewed: viewed,
    }),
    { kind: "activate", panelId: "home", groupId: "g-left" },
  );

  assert.deepEqual(
    planPanelDrop({
      panelId: "c2",
      targetGroupId: "g-left",
      position: "center",
      groups: [menu, left, right],
      lastViewed: viewed,
    }),
    { kind: "move-within", panelId: "c2", targetGroupId: "g-left", evict: [] },
  );

  assert.deepEqual(
    planPanelDrop({
      panelId: "c4",
      targetGroupId: "g-right",
      position: "center",
      groups: [menu, left, right],
      lastViewed: viewed,
      limit: 2,
    }),
    { kind: "add-within", panelId: "c4", targetGroupId: "g-right", referencePanelId: "c3", evict: ["c2"] },
  );

  // 绝不允许拖进菜单组
  assert.deepEqual(
    planPanelDrop({
      panelId: "c4",
      targetGroupId: "g-menu",
      position: "center",
      groups: [menu, left],
      lastViewed: viewed,
    }),
    { kind: "noop" },
  );
});

test("拖到四条边：未开的在对应方向分出一栏；已在组内缓存或别组里的挪出来分栏；单独在目标组里不自拆", () => {
  assert.equal(dropPositionToDirection("top"), "above");
  assert.equal(dropPositionToDirection("bottom"), "below");
  assert.equal(dropPositionToDirection("left"), "left");
  assert.equal(dropPositionToDirection("right"), "right");

  const solo: DockGroupSnapshot = { id: "g-solo", panels: ["home"], activePanel: "home" };
  const multi: DockGroupSnapshot = { id: "g-multi", panels: ["home", "c1"], activePanel: "c1" };

  assert.deepEqual(
    planPanelDrop({
      panelId: "c2",
      targetGroupId: "g-solo",
      position: "right",
      groups: [menu, solo],
      lastViewed: new Map(),
    }),
    { kind: "add-split", panelId: "c2", targetGroupId: "g-solo", direction: "right" },
  );

  assert.deepEqual(
    planPanelDrop({
      panelId: "c2",
      targetGroupId: "g-solo",
      position: "bottom",
      groups: [menu, solo],
      lastViewed: new Map(),
    }),
    { kind: "add-split", panelId: "c2", targetGroupId: "g-solo", direction: "below" },
  );

  // c1 和 home 同在 multi 组里，拖 c1 到 multi 右边 → 挪出去单独成右栏
  assert.deepEqual(
    planPanelDrop({
      panelId: "c1",
      targetGroupId: "g-multi",
      position: "right",
      groups: [menu, multi],
      lastViewed: new Map(),
    }),
    { kind: "move-split", panelId: "c1", targetGroupId: "g-multi", position: "right" },
  );

  // home 已经独自占着 g-solo → 拖到 g-solo 边上不自己拆自己，仅激活
  assert.deepEqual(
    planPanelDrop({
      panelId: "home",
      targetGroupId: "g-solo",
      position: "right",
      groups: [menu, solo],
      lastViewed: new Map(),
    }),
    { kind: "activate", panelId: "home", groupId: "g-solo" },
  );
});

test("侧栏右键「在右边分栏打开」：在当前内容组右侧开出新栏或把已有面板挪到右边", () => {
  const main: DockGroupSnapshot = { id: "g-main", panels: ["home", "c1"], activePanel: "home" };

  assert.deepEqual(
    planSplitRight({ panelId: "c2", groups: [menu, main], activeGroupId: "g-menu", lastContentPanelId: "home" }),
    { kind: "add-split", panelId: "c2", targetGroupId: "g-main", direction: "right" },
  );
  assert.deepEqual(planSplitRight({ panelId: "c1", groups: [menu, main], activeGroupId: "g-main" }), {
    kind: "move-split",
    panelId: "c1",
    targetGroupId: "g-main",
    position: "right",
  });
  assert.deepEqual(planSplitRight({ panelId: "c1", groups: [menu], activeGroupId: "g-menu" }), {
    kind: "add-right-of-menu",
    panelId: "c1",
  });
});
