import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EMPTY_WORKBENCH,
  pickViewOpener,
  readView,
  readViewContext,
  readWorkbenchState,
  viewKey,
  viewUrl,
} from "./workbench.ts";

const layout = (ids: string[]) => ({
  grid: { root: {} },
  panels: Object.fromEntries(ids.map((id) => [id, { id }])),
});

test("清单里的视图：停靠边只认左右下，页面只认 ui 目录里的 html", () => {
  const ok = {
    id: "tree",
    title: "文件",
    icon: "folder",
    page: "tree.html",
    dock: "left",
  };
  assert.deepEqual(readView(ok), ok);
  assert.equal(readView({ ...ok, dock: "top" }), undefined);
  assert.equal(readView({ ...ok, page: "../x.html" }), undefined);
  assert.equal(readView({ ...ok, page: "tree.js" }), undefined);
  assert.equal(readView({ ...ok, title: "" }), undefined);
  assert.equal(readView({ ...ok, icon: "NOPE" })?.icon, "puzzle");
});

test("视图页面的地址带着对话和项目，页面这头读得回来；缺一项就不算视图页面", () => {
  const url = viewUrl("/plugins/ws/ui/tree.html", {
    view: "tree",
    session: "s_1",
    project: "p 1",
  });
  assert.deepEqual(readViewContext(new URL(url, "http://127.0.0.1").search), {
    id: "tree",
    session: "s_1",
    project: "p 1",
  });
  assert.equal(readViewContext("?view=tree&session=s_1"), undefined);
  assert.equal(readViewContext("?view=tree&session=a/b&project=p"), undefined);
  assert.equal(readViewContext(""), undefined);
  assert.ok(
    viewUrl("x.html?v=1", { view: "a", session: "s", project: "p" }).startsWith(
      "x.html?v=1&",
    ),
  );
});

test("版面读回来：版本不认识、不是对象的，从只有对话开始", () => {
  assert.deepEqual(readWorkbenchState(null), EMPTY_WORKBENCH);
  assert.deepEqual(readWorkbenchState({ v: 2, slots: {} }), EMPTY_WORKBENCH);
  assert.deepEqual(readWorkbenchState("x"), EMPTY_WORKBENCH);
});

test("版面读回来：记过的位置逐项查，坏的丢掉、大小收进范围", () => {
  const got = readWorkbenchState({
    v: 1,
    slots: {
      "ws/tree": { dock: "left", size: 240.4 },
      "ws/preview": { dock: "right", size: 99999 },
      "ws/git": { dock: "top", size: 300 },
      "not a key": { dock: "left", size: 300 },
      "ws/x": { dock: "bottom", size: Number.NaN },
    },
  });
  assert.deepEqual(got.slots, {
    "ws/tree": { dock: "left", size: 240 },
    "ws/preview": { dock: "right", size: 4000 },
  });
  assert.equal(got.layout, undefined);
});

test("版面读回来：版面坏了只丢版面，记过的位置留着", () => {
  const slots = { "ws/tree": { dock: "left", size: 240 } };
  // 没有对话、只有对话、有不像视图名的面板、有已经没有的视图：都不要
  for (const bad of [
    layout(["ws/tree"]),
    layout(["chat"]),
    layout(["chat", "home"]),
    { panels: { chat: {}, "ws/tree": {} } },
  ]) {
    assert.deepEqual(readWorkbenchState({ v: 1, slots, layout: bad }), {
      v: 1,
      slots,
    });
  }
  const good = layout(["chat", "ws/tree"]);
  assert.deepEqual(
    readWorkbenchState({ v: 1, slots, layout: good }).layout,
    good,
  );
  assert.deepEqual(
    readWorkbenchState({ v: 1, slots, layout: good }, ["ws/tree"]).layout,
    good,
  );
  assert.equal(
    readWorkbenchState({ v: 1, slots, layout: good }, ["ws/git"]).layout,
    undefined,
  );
});

test("版面太大不收", () => {
  const big = { ...layout(["chat", "ws/tree"]), pad: "x".repeat(70_000) };
  assert.equal(
    readWorkbenchState({ v: 1, slots: {}, layout: big }).layout,
    undefined,
  );
});

test("工作台里谁来处理：只认声明了 view 的，扩展名要对上，视图得真有", () => {
  const file = { kind: "file", project: "p", path: "docs/a.MD" } as const;
  const views = [
    {
      id: "preview",
      title: "预览",
      icon: "x",
      page: "p.html",
      dock: "right" as const,
    },
  ];
  assert.equal(
    pickViewOpener([{ id: "old", opens: [{ kind: "file" }] }], file),
    undefined,
  );
  assert.deepEqual(
    pickViewOpener(
      [
        { id: "old", opens: [{ kind: "file" }] },
        {
          id: "img",
          views,
          opens: [{ kind: "file", exts: [".png"], view: "preview" }],
        },
        {
          id: "ws",
          views,
          opens: [{ kind: "file", exts: [".md"], view: "preview" }],
        },
      ],
      file,
    ),
    { plugin: "ws", view: "preview" },
  );
  assert.equal(
    pickViewOpener(
      [{ id: "ws", views: [], opens: [{ kind: "file", view: "preview" }] }],
      file,
    ),
    undefined,
  );
  assert.equal(
    pickViewOpener(
      [{ id: "ws", views, opens: [{ kind: "commit", view: "preview" }] }],
      file,
    ),
    undefined,
  );
  // 没写 view 的声明不算，哪怕插件有视图
  assert.equal(
    pickViewOpener([{ id: "ws", views, opens: [{ kind: "file" }] }], file),
    undefined,
  );
  assert.equal(viewKey("ws", "preview"), "ws/preview");
});
