import assert from "node:assert/strict";
import { test } from "node:test";
import { HOME_GRID } from "../panels/home/grid.ts";
import { canGoOn, categoryOf, WidgetRegistry, type WidgetSpec } from "./registry.ts";

const spec = (over: Partial<WidgetSpec> = {}): WidgetSpec => ({
  id: "demo.clock",
  name: "widgets:clock.name",
  description: "widgets:clock.description",
  sizes: [{ w: 4, h: 3 }],
  view: () => ({ shape: "figure", value: "12:00" }),
  ...over,
});

test("登记、取用、列出、取消登记", () => {
  const registry = new WidgetRegistry(HOME_GRID);
  const off = registry.register(spec());
  assert.equal(registry.get("demo.clock")?.name, "widgets:clock.name");
  assert.deepEqual(registry.sizesOf("demo.clock"), [{ w: 4, h: 3 }]);
  assert.equal(registry.list().length, 1);
  off();
  assert.equal(registry.get("demo.clock"), undefined);
  assert.equal(registry.sizesOf("demo.clock"), undefined);
});

test("编号重复、编号不合规矩的登记不进来", () => {
  const registry = new WidgetRegistry(HOME_GRID);
  registry.register(spec());
  assert.throws(() => registry.register(spec()), /duplicated/);
  assert.throws(() => registry.register(spec({ id: "clock" })), /malformed/);
  assert.throws(() => registry.register(spec({ id: "Demo.Clock" })), /malformed/);
});

test("没有尺寸、尺寸放不进首页的登记不进来", () => {
  const registry = new WidgetRegistry(HOME_GRID);
  assert.throws(() => registry.register(spec({ sizes: [] })), /no size/);
  for (const size of [
    { w: 0, h: 1 },
    { w: 22, h: 1 },
    { w: 1, h: 14 },
    { w: 1.5, h: 1 },
  ]) {
    assert.throws(() => registry.register(spec({ id: "demo.big", sizes: [size] })), /does not fit/);
  }
  registry.register(spec({ id: "demo.full", sizes: [{ w: 21, h: 13 }] }));
});

test("旧的取消登记不会把后来同名登记的删掉", () => {
  const registry = new WidgetRegistry(HOME_GRID);
  const off = registry.register(spec());
  off();
  registry.register(spec({ name: "widgets:clock2.name" }));
  off();
  assert.equal(registry.get("demo.clock")?.name, "widgets:clock2.name");
});

test("登记、撤销都通知；撤销别人登记的同名组件不算", () => {
  const registry = new WidgetRegistry({ cols: 21, rows: 13, cell: 44, gap: 8 });
  let n = 0;
  const off = registry.subscribe(() => n++);
  const spec = {
    id: "x.a",
    name: "",
    description: "",
    sizes: [{ w: 1, h: 1 }],
    view: () => ({ shape: "figure" as const, value: "" }),
  };
  const undo = registry.register(spec);
  assert.equal(n, 1);
  undo();
  assert.equal(n, 2);
  undo();
  assert.equal(n, 2, "撤第二次没东西可撤，不通知");
  off();
  registry.register(spec);
  assert.equal(n, 2, "停止后不再通知");
});

test("能不能上岛：组件自己的 places，加上这个尺寸岛上放不放得下；分类按 id 前缀", () => {
  const base = { name: "", description: "", view: () => ({ shape: "figure" as const, value: "" }) };
  const wide = { ...base, id: "demo.wide", sizes: [{ w: 16, h: 2 }] };
  const both = {
    ...base,
    id: "system.both",
    sizes: [
      { w: 16, h: 2 },
      { w: 2, h: 1 },
    ],
  };
  const page = { ...base, id: "lyrics.page", sizes: [{ w: 2, h: 1 }], places: ["home"] as const };
  assert.equal(canGoOn(wide, "island"), false);
  assert.equal(canGoOn(wide, "home"), true);
  assert.equal(canGoOn(both, "island"), true, "有一种尺寸放得下就算能上岛");
  assert.equal(canGoOn(both, "island", { w: 16, h: 2 }), false, "这一种尺寸放不下");
  assert.equal(canGoOn(page, "island"), false, "页面组件只能放首页");
  assert.equal(categoryOf(page), "lyrics");
});
