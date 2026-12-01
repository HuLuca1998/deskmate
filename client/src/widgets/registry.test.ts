import assert from "node:assert/strict";
import { test } from "node:test";
import { HOME_GRID } from "../panels/home/grid.ts";
import { WidgetRegistry, type WidgetSpec } from "./registry.ts";

const spec = (over: Partial<WidgetSpec> = {}): WidgetSpec => ({
  id: "demo.clock",
  name: "时钟",
  description: "现在几点",
  sizes: [{ w: 4, h: 3 }],
  view: () => ({ shape: "figure", value: "12:00" }),
  ...over,
});

test("登记、取用、列出、取消登记", () => {
  const registry = new WidgetRegistry(HOME_GRID);
  const off = registry.register(spec());
  assert.equal(registry.get("demo.clock")?.name, "时钟");
  assert.deepEqual(registry.sizesOf("demo.clock"), [{ w: 4, h: 3 }]);
  assert.equal(registry.list().length, 1);
  off();
  assert.equal(registry.get("demo.clock"), undefined);
  assert.equal(registry.sizesOf("demo.clock"), undefined);
});

test("编号重复、编号不合规矩的登记不进来", () => {
  const registry = new WidgetRegistry(HOME_GRID);
  registry.register(spec());
  assert.throws(() => registry.register(spec()), /重复/);
  assert.throws(() => registry.register(spec({ id: "clock" })), /规矩/);
  assert.throws(() => registry.register(spec({ id: "Demo.Clock" })), /规矩/);
});

test("没有尺寸、尺寸放不进首页的登记不进来", () => {
  const registry = new WidgetRegistry(HOME_GRID);
  assert.throws(() => registry.register(spec({ sizes: [] })), /没有尺寸/);
  for (const size of [
    { w: 0, h: 1 },
    { w: 22, h: 1 },
    { w: 1, h: 14 },
    { w: 1.5, h: 1 },
  ]) {
    assert.throws(
      () => registry.register(spec({ id: "demo.big", sizes: [size] })),
      /放不进/,
    );
  }
  registry.register(spec({ id: "demo.full", sizes: [{ w: 21, h: 13 }] }));
});

test("旧的取消登记不会把后来同名登记的删掉", () => {
  const registry = new WidgetRegistry(HOME_GRID);
  const off = registry.register(spec());
  off();
  registry.register(spec({ name: "新时钟" }));
  off();
  assert.equal(registry.get("demo.clock")?.name, "新时钟");
});
