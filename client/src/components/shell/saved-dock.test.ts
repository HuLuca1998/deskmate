import assert from "node:assert/strict";
import { test } from "node:test";
import {
  pruneRetiredPanels,
  RETIRED_PANELS,
  readSavedPinnedTabs,
  SAVED_PINNED_TABS_KEY,
  startupPanel,
  stripSavedDockExtras,
  withSavedPinnedTabs,
} from "./saved-dock.ts";

const makePanel = (id: string, component = id) => ({
  id,
  contentComponent: component,
  title: id,
});

test("默认已下线面板表包含 mcp", () => {
  assert.ok(RETIRED_PANELS.has("mcp"));
});

test("版面里没有已下线面板时原样返回，引用不变", () => {
  const saved = {
    grid: {
      orientation: "HORIZONTAL",
      width: 1200,
      height: 800,
      root: {
        type: "branch",
        size: 1200,
        data: [
          { type: "leaf", size: 200, data: { id: "g-menu", views: ["menu"], activeView: "menu" } },
          { type: "leaf", size: 1000, data: { id: "g-home", views: ["home"], activeView: "home" } },
        ],
      },
    },
    panels: { menu: makePanel("menu"), home: makePanel("home") },
    activeGroup: "g-home",
  };
  assert.equal(pruneRetiredPanels(saved), saved);
  assert.equal(pruneRetiredPanels(null), null);
});

test("mcp 单独占一个分屏组时：收掉面板和空组，保留其余分组并修正 activeGroup", () => {
  const saved = {
    grid: {
      orientation: "HORIZONTAL",
      width: 1200,
      height: 800,
      root: {
        type: "branch",
        size: 1200,
        data: [
          { type: "leaf", size: 200, data: { id: "g-menu", views: ["menu"], activeView: "menu" } },
          { type: "leaf", size: 500, data: { id: "g-home", views: ["home"], activeView: "home" } },
          { type: "leaf", size: 500, data: { id: "g-mcp", views: ["mcp"], activeView: "mcp" } },
        ],
      },
    },
    panels: { menu: makePanel("menu"), home: makePanel("home"), mcp: makePanel("mcp") },
    activeGroup: "g-mcp",
  };
  const cleaned = pruneRetiredPanels(saved) as Record<string, unknown>;
  assert.ok(cleaned);
  assert.deepEqual(Object.keys(cleaned.panels as Record<string, unknown>).sort(), ["home", "menu"]);
  const root = (cleaned.grid as { root: { data: Array<{ data: { id: string; views: string[] }; size: number }> } })
    .root;
  assert.equal(root.data.length, 2, "空掉的 mcp 分组已移除，不留空组");
  assert.deepEqual(
    root.data.map((n) => n.data.id),
    ["g-menu", "g-home"],
  );
  assert.equal(cleaned.activeGroup, "g-menu", "原先指向空组的 activeGroup 切到存活分组");
  // 原对象不被原地修改
  assert.ok("mcp" in saved.panels);
});

test("mcp 和别的面板叠在同一组且正在激活时：只收掉 mcp，activeView 回退到同组剩余页签", () => {
  const saved = {
    grid: {
      orientation: "HORIZONTAL",
      width: 1200,
      height: 800,
      root: {
        type: "branch",
        size: 1200,
        data: [
          { type: "leaf", size: 200, data: { id: "g-menu", views: ["menu"], activeView: "menu" } },
          {
            type: "leaf",
            size: 1000,
            data: {
              id: "g-main",
              views: ["home", "mcp", "sessions"],
              activeView: "mcp",
              tabGroups: [{ id: "tg1", panelIds: ["mcp"] }],
            },
          },
        ],
      },
    },
    panels: {
      menu: makePanel("menu"),
      home: makePanel("home"),
      mcp: makePanel("mcp"),
      sessions: makePanel("sessions"),
    },
    activeGroup: "g-main",
  };
  const cleaned = pruneRetiredPanels(saved) as {
    panels: Record<string, unknown>;
    activeGroup: string;
    grid: { root: { data: Array<{ data: { views: string[]; activeView: string; tabGroups?: unknown[] } }> } };
  };
  assert.deepEqual(Object.keys(cleaned.panels).sort(), ["home", "menu", "sessions"]);
  const main = cleaned.grid.root.data[1]?.data;
  assert.deepEqual(main?.views, ["home", "sessions"]);
  assert.equal(main?.activeView, "home");
  assert.deepEqual(main?.tabGroups, []);
  assert.equal(cleaned.activeGroup, "g-main");
});

test("嵌套分屏里一侧只有 mcp 时：拆包单子分支，不留多余空层", () => {
  const saved = {
    grid: {
      orientation: "HORIZONTAL",
      width: 1200,
      height: 800,
      root: {
        type: "branch",
        size: 1200,
        data: [
          { type: "leaf", size: 200, data: { id: "g-menu", views: ["menu"], activeView: "menu" } },
          {
            type: "branch",
            size: 1000,
            data: [
              { type: "leaf", size: 400, data: { id: "g-mcp", views: ["mcp"], activeView: "mcp" } },
              { type: "leaf", size: 400, data: { id: "g-chat", views: ["chat:1"], activeView: "chat:1" } },
            ],
          },
        ],
      },
    },
    panels: { menu: makePanel("menu"), mcp: makePanel("mcp"), "chat:1": makePanel("chat:1", "chat") },
    activeGroup: "g-chat",
  };
  const cleaned = pruneRetiredPanels(saved) as {
    grid: { root: { data: Array<{ type: string; size: number; data: { id: string } }> } };
  };
  assert.equal(cleaned.grid.root.data.length, 2);
  const right = cleaned.grid.root.data[1];
  assert.equal(right?.type, "leaf", "单子分支已拆包为叶节点");
  assert.equal(right?.data.id, "g-chat");
  assert.equal(right?.size, 1000, "拆包后继承原分支尺寸");
});

test("版面里全部都是已下线面板时返回 null，交由外层退回默认版面", () => {
  const onlyMcp = {
    grid: {
      orientation: "HORIZONTAL",
      width: 1200,
      height: 800,
      root: {
        type: "branch",
        size: 1200,
        data: [{ type: "leaf", size: 1200, data: { id: "g-mcp", views: ["mcp"], activeView: "mcp" } }],
      },
    },
    panels: { mcp: makePanel("mcp") },
    activeGroup: "g-mcp",
  };
  assert.equal(pruneRetiredPanels(onlyMcp), null);
});

test("readSavedPinnedTabs 按 unknown 逐项查：过滤非法值、重复项、菜单、已下线面板与不存在的面板", () => {
  assert.deepEqual(readSavedPinnedTabs(null), []);
  assert.deepEqual(readSavedPinnedTabs("bad"), []);
  assert.deepEqual(readSavedPinnedTabs({ [SAVED_PINNED_TABS_KEY]: "not-array" }), []);

  const raw = {
    [SAVED_PINNED_TABS_KEY]: ["home", 42, "", "menu", "mcp", "chat:1", "home", "chat:gone", "x".repeat(201)],
  };
  assert.deepEqual(readSavedPinnedTabs(raw), ["home", "chat:1", "chat:gone"]);
  assert.deepEqual(readSavedPinnedTabs(raw, new Set(["home", "chat:1"])), ["home", "chat:1"]);
});

test("withSavedPinnedTabs 与 stripSavedDockExtras 往返一致，pruneRetiredPanels 同步清理置顶名单", () => {
  const base = {
    grid: {
      orientation: "HORIZONTAL",
      width: 1200,
      height: 800,
      root: {
        type: "branch",
        size: 1200,
        data: [
          { type: "leaf", size: 200, data: { id: "g-menu", views: ["menu"], activeView: "menu" } },
          { type: "leaf", size: 1000, data: { id: "g-main", views: ["home", "mcp"], activeView: "home" } },
        ],
      },
    },
    panels: { menu: makePanel("menu"), home: makePanel("home"), mcp: makePanel("mcp") },
    activeGroup: "g-main",
  };

  const withPins = withSavedPinnedTabs(base, new Set(["menu", "home", "mcp", "missing"]));
  assert.deepEqual(withPins[SAVED_PINNED_TABS_KEY], ["home"], "菜单、已下线、面板表里没有的都不存");
  assert.equal(SAVED_PINNED_TABS_KEY in stripSavedDockExtras(withPins), false);
  assert.equal(withSavedPinnedTabs(base, new Set()), base, "空置顶集不污染原对象");

  // 老存盘里把已下线的 mcp 记在 pinnedTabs 里时，pruneRetiredPanels 同步清掉
  const legacy = { ...base, [SAVED_PINNED_TABS_KEY]: ["mcp", "home"] };
  const cleaned = pruneRetiredPanels(legacy) as Record<string, unknown>;
  assert.deepEqual(cleaned[SAVED_PINNED_TABS_KEY], ["home"]);
});

test("启动停在哪：没恢复出版面就停在首页；恢复了就和上次关闭时一样，关掉的首页不补回来", () => {
  assert.deepEqual(startupPanel(false, ["menu", "home"], "home"), { addHome: false, active: "home" });
  assert.deepEqual(startupPanel(false, ["menu"], undefined), { addHome: true, active: "home" });
  // 上次关了首页、停在对话上：不补首页，还停在那个对话
  assert.deepEqual(startupPanel(true, ["menu", "chat:a", "chat:b"], "chat:b"), { addHome: false, active: "chat:b" });
  // 首页还在，但上次停在对话上：不抢回首页
  assert.deepEqual(startupPanel(true, ["menu", "home", "chat:a"], "chat:a"), { addHome: false, active: "chat:a" });
  // 上次焦点在菜单上或读不出来：有首页停首页，没有就停第一个内容面板
  assert.deepEqual(startupPanel(true, ["menu", "home", "chat:a"], "menu"), { addHome: false, active: "home" });
  assert.deepEqual(startupPanel(true, ["menu", "chat:a"], undefined), { addHome: false, active: "chat:a" });
  // 恢复出来只剩菜单：补一个首页
  assert.deepEqual(startupPanel(true, ["menu"], "menu"), { addHome: true, active: "home" });
});
