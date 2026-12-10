import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canCloseContentPanel,
  countContentPanels,
  type DockGroupSnapshot,
  isContentPanel,
  resolveCloseAction,
  shouldShowGroupCloseButton,
  shouldShowTabCloseButton,
} from "./panel-close.ts";
import { MENU_PANEL } from "./panels.ts";

const menuGroup: DockGroupSnapshot = { id: "g-menu", panels: [MENU_PANEL], activePanel: MENU_PANEL };

test("只剩最后一个内容面板（不算菜单组）时不给叉，也不允许关闭", () => {
  const onlyHome: DockGroupSnapshot = { id: "g-home", panels: ["home"], activePanel: "home" };
  const groups = [menuGroup, onlyHome];

  assert.equal(isContentPanel(MENU_PANEL), false);
  assert.equal(isContentPanel("home"), true);
  assert.equal(countContentPanels(groups), 1);
  assert.equal(canCloseContentPanel(groups), false);
  assert.equal(shouldShowGroupCloseButton(onlyHome, groups), false);
  assert.equal(shouldShowGroupCloseButton(menuGroup, groups), false);
  assert.equal(shouldShowTabCloseButton(onlyHome, "home", groups), false);
});

test("分屏成两个单独组时，每个单独组都在标签栏右端露叉，且页签上不露叉", () => {
  const home: DockGroupSnapshot = { id: "g-home", panels: ["home"], activePanel: "home" };
  const mcp: DockGroupSnapshot = { id: "g-mcp", panels: ["mcp"], activePanel: "mcp" };
  const groups = [menuGroup, home, mcp];

  assert.equal(countContentPanels(groups), 2);
  assert.equal(canCloseContentPanel(groups), true);
  assert.equal(shouldShowGroupCloseButton(home, groups), true);
  assert.equal(shouldShowGroupCloseButton(mcp, groups), true);
  assert.equal(shouldShowGroupCloseButton(menuGroup, groups), false, "菜单组绝不露叉");
  assert.equal(shouldShowTabCloseButton(home, "home", groups), false, "单独组页签不露叉，全组只露一处");
  assert.equal(shouldShowTabCloseButton(mcp, "mcp", groups), false);
});

test("同组并列多个页签时右端不露叉，叉在每个页签上；旁边的单独组照常在右端露叉", () => {
  const multi: DockGroupSnapshot = { id: "g-multi", panels: ["home", "sessions"], activePanel: "home" };
  const solo: DockGroupSnapshot = { id: "g-mcp", panels: ["mcp"], activePanel: "mcp" };
  const groups = [menuGroup, multi, solo];

  assert.equal(countContentPanels(groups), 3);
  assert.equal(shouldShowGroupCloseButton(multi, groups), false, "多页签组右端不出现叉");
  assert.equal(shouldShowTabCloseButton(multi, "home", groups), true);
  assert.equal(shouldShowTabCloseButton(multi, "sessions", groups), true);
  assert.equal(shouldShowTabCloseButton(multi, "mcp", groups), false, "不在这组里的面板返回 false");
  assert.equal(shouldShowGroupCloseButton(solo, groups), true, "旁边的单独组右端露叉");
  assert.equal(shouldShowTabCloseButton(solo, "mcp", groups), false);
});

test("整窗只有一个多页签组（2 个内容面板）时，右端不露叉，页签上露叉", () => {
  const multi: DockGroupSnapshot = { id: "g-multi", panels: ["home", "mcp"], activePanel: "mcp" };
  const groups = [menuGroup, multi];

  assert.equal(shouldShowGroupCloseButton(multi, groups), false);
  assert.equal(shouldShowTabCloseButton(multi, "home", groups), true);
  assert.equal(shouldShowTabCloseButton(multi, "mcp", groups), true);
  assert.equal(shouldShowTabCloseButton(menuGroup, MENU_PANEL, groups), false);
});

test("⌘W：设置对话框开着时优先关设置，不管剩几个面板都不关面板或窗口", () => {
  const home: DockGroupSnapshot = { id: "g-home", panels: ["home"], activePanel: "home" };
  const mcp: DockGroupSnapshot = { id: "g-mcp", panels: ["mcp"], activePanel: "mcp" };

  assert.deepEqual(resolveCloseAction({ groups: [menuGroup, home], activeGroupId: "g-home", settingsOpen: true }), {
    kind: "close-settings",
  });
  assert.deepEqual(resolveCloseAction({ groups: [menuGroup, home, mcp], activeGroupId: "g-mcp", settingsOpen: true }), {
    kind: "close-settings",
  });
});

test("⌘W：只剩最后一个内容面板（或没有内容面板）时收起客户端窗口", () => {
  const home: DockGroupSnapshot = { id: "g-home", panels: ["home"], activePanel: "home" };

  assert.deepEqual(resolveCloseAction({ groups: [menuGroup, home], activeGroupId: "g-home" }), {
    kind: "close-window",
  });
  assert.deepEqual(resolveCloseAction({ groups: [menuGroup], activeGroupId: "g-menu" }), {
    kind: "close-window",
  });
});

test("⌘W：有两个以上内容面板时关当前激活组里亮着的面板", () => {
  const left: DockGroupSnapshot = { id: "g-left", panels: ["home", "sessions"], activePanel: "sessions" };
  const right: DockGroupSnapshot = { id: "g-right", panels: ["mcp"], activePanel: "mcp" };
  const groups = [menuGroup, left, right];

  assert.deepEqual(resolveCloseAction({ groups, activeGroupId: "g-left" }), {
    kind: "close-panel",
    panelId: "sessions",
  });
  assert.deepEqual(resolveCloseAction({ groups, activeGroupId: "g-right" }), {
    kind: "close-panel",
    panelId: "mcp",
  });
});

test("⌘W：焦点停在菜单组时绝不关菜单，先回退到最近的内容面板，再回退到首个内容组", () => {
  const left: DockGroupSnapshot = { id: "g-left", panels: ["home", "sessions"], activePanel: "sessions" };
  const right: DockGroupSnapshot = { id: "g-right", panels: ["mcp"], activePanel: "mcp" };
  const groups = [menuGroup, left, right];

  assert.deepEqual(resolveCloseAction({ groups, activeGroupId: "g-menu", lastContentPanelId: "mcp" }), {
    kind: "close-panel",
    panelId: "mcp",
  });
  // 最近记录的面板已关掉或误记为菜单时，回退到第一个内容组里亮着的内容面板
  assert.deepEqual(resolveCloseAction({ groups, activeGroupId: "g-menu", lastContentPanelId: "gone-panel" }), {
    kind: "close-panel",
    panelId: "sessions",
  });
  assert.deepEqual(resolveCloseAction({ groups, activeGroupId: "g-menu", lastContentPanelId: MENU_PANEL }), {
    kind: "close-panel",
    panelId: "sessions",
  });
  assert.deepEqual(resolveCloseAction({ groups, activeGroupId: undefined }), {
    kind: "close-panel",
    panelId: "sessions",
  });
});

test("⌘W：激活组的 activePanel 失效或指向菜单时，仍挑选该组里的内容面板", () => {
  const weird: DockGroupSnapshot = { id: "g-weird", panels: [MENU_PANEL, "home"], activePanel: MENU_PANEL };
  const stale: DockGroupSnapshot = { id: "g-stale", panels: ["mcp", "sessions"], activePanel: "missing" };

  assert.deepEqual(resolveCloseAction({ groups: [weird, stale], activeGroupId: "g-weird" }), {
    kind: "close-panel",
    panelId: "home",
  });
  assert.deepEqual(resolveCloseAction({ groups: [weird, stale], activeGroupId: "g-stale" }), {
    kind: "close-panel",
    panelId: "mcp",
  });
});

test("置顶页签不露叉（多页签和单独组都不露），⌘W 命中置顶页签返回 pinned-reject 而不是关闭或收窗", () => {
  const multi: DockGroupSnapshot = { id: "g-multi", panels: ["home", "chat:1"], activePanel: "home" };
  const solo: DockGroupSnapshot = { id: "g-solo", panels: ["chat:2"], activePanel: "chat:2" };
  const groups = [menuGroup, multi, solo];
  const pinned = new Set(["home", "chat:2"]);

  assert.equal(shouldShowTabCloseButton(multi, "home", groups, pinned), false, "置顶页签上没有叉");
  assert.equal(shouldShowTabCloseButton(multi, "chat:1", groups, pinned), true, "同组未置顶页签照常露叉");
  assert.equal(shouldShowGroupCloseButton(solo, groups, pinned), false, "单独组且已置顶时右端也不露叉");

  assert.deepEqual(resolveCloseAction({ groups, activeGroupId: "g-multi", pinned }), {
    kind: "pinned-reject",
    panelId: "home",
  });
  // 整窗只剩这一个置顶内容面板时，⌘W 仍然拒绝关闭而不是静默收窗
  assert.deepEqual(resolveCloseAction({ groups: [menuGroup, solo], activeGroupId: "g-solo", pinned }), {
    kind: "pinned-reject",
    panelId: "chat:2",
  });
  // 设置框开着时依然优先关设置
  assert.deepEqual(resolveCloseAction({ groups, activeGroupId: "g-multi", pinned, settingsOpen: true }), {
    kind: "close-settings",
  });
});
