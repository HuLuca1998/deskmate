import assert from "node:assert/strict";
import { test } from "node:test";
import {
  pruneRetiredPanels,
  pruneUnknownPanels,
  RETIRED_PANELS,
  startupPanel,
  stripSavedDockExtras,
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

test("mcp 和别的面板叠在同一组且正在激活时：只收掉 mcp，activeView 回退到同组剩余面板", () => {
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

test("老存盘里残留的 pinnedTabs 字段读到时静默剥掉、不报错，没有时原样返回", () => {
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

  assert.equal(stripSavedDockExtras(base), base, "没有多余字段时原样返回");

  const legacy = { ...base, pinnedTabs: ["home", "chat:1"] };
  const stripped = stripSavedDockExtras(legacy);
  assert.equal("pinnedTabs" in stripped, false, "老存盘里的 pinnedTabs 被静默剥掉");
  assert.deepEqual(stripped.panels, base.panels);

  // pruneRetiredPanels 清理老版面时也顺手去掉 pinnedTabs
  const cleaned = pruneRetiredPanels(legacy) as Record<string, unknown>;
  assert.equal("pinnedTabs" in cleaned, false);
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
  // 上次最后点的是左边菜单（焦点在菜单组）：停在内容组露着的那页，不回首页
  assert.deepEqual(startupPanel(true, ["menu", "home", "plugin:a"], "menu", ["menu", "plugin:a"]), {
    addHome: false,
    active: "plugin:a",
  });
  // 露着的那页读不出来：照旧回首页
  assert.deepEqual(startupPanel(true, ["menu", "home", "plugin:a"], "menu", ["menu"]), {
    addHome: false,
    active: "home",
  });
  // 恢复出来只剩菜单：补一个首页
  assert.deepEqual(startupPanel(true, ["menu"], "menu"), { addHome: true, active: "home" });
});

const leaf = (id: string, view: string, size: number) => ({
  type: "leaf",
  size,
  data: { id, views: [view], activeView: view },
});

test("三层嵌套里收掉一块：隔一层的分支摊平到同向的那一层，不让它换层转 90°", () => {
  // 根（横）→ [A, 竖向分支 → [只有 mcp 的叶, 横向分支 → [B, C]]]。B、C 本来左右并排
  const saved = {
    grid: {
      orientation: "HORIZONTAL",
      width: 1200,
      height: 800,
      root: {
        type: "branch",
        size: 800,
        data: [
          leaf("g-a", "menu", 200),
          {
            type: "branch",
            size: 1000,
            data: [
              leaf("g-mcp", "mcp", 300),
              { type: "branch", size: 500, data: [leaf("g-b", "home", 600), leaf("g-c", "chat:1", 400)] },
            ],
          },
        ],
      },
    },
    panels: { menu: makePanel("menu"), mcp: makePanel("mcp"), home: makePanel("home"), "chat:1": makePanel("chat:1") },
  };
  const cleaned = pruneRetiredPanels(saved) as {
    grid: { root: { data: Array<{ type: string; size: number; data: { id: string } }> } };
  };
  const kids = cleaned.grid.root.data;
  assert.deepEqual(
    kids.map((k) => [k.type, k.data.id]),
    [
      ["leaf", "g-a"],
      ["leaf", "g-b"],
      ["leaf", "g-c"],
    ],
    "B、C 成了根的直接孩子，还是左右并排",
  );
  assert.deepEqual(
    kids.map((k) => k.size),
    [200, 600, 400],
    "B、C 按原来的比例分那一格（1000）",
  );
});

test("存盘里有不认识的面板：只收掉它，别的面板和分栏原样留着", () => {
  const saved = {
    grid: {
      orientation: "HORIZONTAL",
      width: 1200,
      height: 800,
      root: {
        type: "branch",
        size: 800,
        data: [leaf("g-menu", "menu", 200), leaf("g-new", "from-the-future", 400), leaf("g-chat", "chat:1", 600)],
      },
    },
    panels: { menu: makePanel("menu"), "from-the-future": makePanel("from-the-future"), "chat:1": makePanel("chat:1") },
    activeGroup: "g-new",
  };
  const known = (id: string) => id === "menu" || id.startsWith("chat:");
  const cleaned = pruneUnknownPanels(saved, known) as {
    panels: Record<string, unknown>;
    activeGroup: string;
    grid: { root: { data: Array<{ data: { id: string } }> } };
  };
  assert.deepEqual(Object.keys(cleaned.panels), ["menu", "chat:1"]);
  assert.deepEqual(
    cleaned.grid.root.data.map((k) => k.data.id),
    ["g-menu", "g-chat"],
  );
  assert.equal(cleaned.activeGroup, "g-menu", "激活的那组没了就落到剩下的第一组");
  const allKnown = { ...saved, panels: { menu: makePanel("menu") } };
  assert.equal(pruneUnknownPanels(allKnown, known), allKnown, "都认识就原样返回");
});
