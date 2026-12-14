import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canCloseContentGroup,
  countContentGroups,
  type DockGroupSnapshot,
  isContentGroup,
  isContentPanel,
  pickTargetContentGroup,
  resolveCloseAction,
  shouldShowGroupCloseButton,
} from "./panel-close.ts";
import { MENU_PANEL } from "./panels.ts";

const menuGroup: DockGroupSnapshot = { id: "g-menu", panels: [MENU_PANEL], activePanel: MENU_PANEL };

test("只剩最后一个内容分组时不给叉，即使里面缓存了多个隐藏面板也不给关", () => {
  const onlyGroup: DockGroupSnapshot = {
    id: "g-main",
    panels: ["home", "chat:1", "chat:2"],
    activePanel: "chat:2",
  };
  const groups = [menuGroup, onlyGroup];

  assert.equal(isContentPanel(MENU_PANEL), false);
  assert.equal(isContentPanel("home"), true);
  assert.equal(isContentGroup(menuGroup), false);
  assert.equal(isContentGroup(onlyGroup), true);
  assert.equal(countContentGroups(groups), 1);
  assert.equal(canCloseContentGroup(groups), false);
  assert.equal(shouldShowGroupCloseButton(onlyGroup, groups), false);
  assert.equal(shouldShowGroupCloseButton(menuGroup, groups), false);
});

test("分屏成多个内容分组时，每个内容分组右端都露叉，菜单组绝不露叉", () => {
  const left: DockGroupSnapshot = { id: "g-left", panels: ["home", "chat:1"], activePanel: "chat:1" };
  const right: DockGroupSnapshot = { id: "g-right", panels: ["chat:2"], activePanel: "chat:2" };
  const groups = [menuGroup, left, right];

  assert.equal(countContentGroups(groups), 2);
  assert.equal(canCloseContentGroup(groups), true);
  assert.equal(shouldShowGroupCloseButton(left, groups), true);
  assert.equal(shouldShowGroupCloseButton(right, groups), true);
  assert.equal(shouldShowGroupCloseButton(menuGroup, groups), false, "菜单组绝不露叉");
});

test("⌘W：设置对话框开着时优先关设置，不管剩几组都不关分栏或窗口", () => {
  const left: DockGroupSnapshot = { id: "g-left", panels: ["home"], activePanel: "home" };
  const right: DockGroupSnapshot = { id: "g-right", panels: ["chat:1"], activePanel: "chat:1" };

  assert.deepEqual(resolveCloseAction({ groups: [menuGroup, left], activeGroupId: "g-left", settingsOpen: true }), {
    kind: "close-settings",
  });
  assert.deepEqual(
    resolveCloseAction({ groups: [menuGroup, left, right], activeGroupId: "g-right", settingsOpen: true }),
    { kind: "close-settings" },
  );
});

test("⌘W：只剩最后一个内容分组（或没有内容组）时收起窗口，哪怕组内有多个缓存面板", () => {
  const main: DockGroupSnapshot = { id: "g-main", panels: ["home", "chat:1", "chat:2"], activePanel: "chat:2" };

  assert.deepEqual(resolveCloseAction({ groups: [menuGroup, main], activeGroupId: "g-main" }), {
    kind: "close-window",
  });
  assert.deepEqual(resolveCloseAction({ groups: [menuGroup], activeGroupId: "g-menu" }), {
    kind: "close-window",
  });
});

test("⌘W：有多个内容分组时关当前激活的那一整栏", () => {
  const left: DockGroupSnapshot = { id: "g-left", panels: ["home", "sessions"], activePanel: "sessions" };
  const right: DockGroupSnapshot = { id: "g-right", panels: ["chat:1"], activePanel: "chat:1" };
  const groups = [menuGroup, left, right];

  assert.deepEqual(resolveCloseAction({ groups, activeGroupId: "g-left" }), {
    kind: "close-group",
    groupId: "g-left",
  });
  assert.deepEqual(resolveCloseAction({ groups, activeGroupId: "g-right" }), {
    kind: "close-group",
    groupId: "g-right",
  });
});

test("⌘W：焦点停在菜单组时绝不关菜单，回退到最近内容面板所在组，再回退到首个内容组", () => {
  const left: DockGroupSnapshot = { id: "g-left", panels: ["home", "sessions"], activePanel: "sessions" };
  const right: DockGroupSnapshot = { id: "g-right", panels: ["chat:1"], activePanel: "chat:1" };
  const groups = [menuGroup, left, right];

  assert.deepEqual(resolveCloseAction({ groups, activeGroupId: "g-menu", lastContentPanelId: "chat:1" }), {
    kind: "close-group",
    groupId: "g-right",
  });
  assert.deepEqual(resolveCloseAction({ groups, activeGroupId: "g-menu", lastContentPanelId: "gone-panel" }), {
    kind: "close-group",
    groupId: "g-left",
  });
  assert.deepEqual(resolveCloseAction({ groups, activeGroupId: "g-menu", lastContentPanelId: MENU_PANEL }), {
    kind: "close-group",
    groupId: "g-left",
  });
  assert.deepEqual(resolveCloseAction({ groups, activeGroupId: undefined }), {
    kind: "close-group",
    groupId: "g-left",
  });
  assert.equal(pickTargetContentGroup({ groups: [menuGroup], activeGroupId: "g-menu" }), undefined);
});
