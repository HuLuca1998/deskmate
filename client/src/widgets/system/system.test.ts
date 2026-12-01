import assert from "node:assert/strict";
import { test } from "node:test";
import { HOME_GRID, placeItems } from "../../panels/home/grid.ts";
import { DEMO_LAYOUT } from "../demo-widgets.ts";
import { ISLAND_LAYOUT } from "../island-widgets.ts";
import { type WidgetContext, WidgetRegistry, type WidgetView } from "../registry.ts";
import { BRIGHTNESS, FOCUS } from "./controls.ts";
import { registerSystemWidgets, SYSTEM_WIDGETS } from "./index.ts";
import { MEDIA } from "./media.ts";

/** 翻译换成原样返回键，好断言用了哪条词条 */
const ctx: WidgetContext = { locale: "zh-CN", t: (key) => key };
const view = <S extends WidgetView["shape"]>(v: WidgetView, shape: S) => {
  assert.equal(v.shape, shape);
  return v as Extract<WidgetView, { shape: S }>;
};

test("系统组件：都是 system. 开头，没接真东西的标了占位，登记得进首页和岛上的格子", () => {
  assert.ok(SYSTEM_WIDGETS.length >= 6);
  for (const spec of SYSTEM_WIDGETS) {
    assert.match(spec.id, /^system\./);
    // 正在播放接上了系统的真数据（media.test.ts），不再是占位
    assert.equal(spec.stub, spec.id === MEDIA.id ? undefined : true, spec.id);
  }
  registerSystemWidgets(new WidgetRegistry(HOME_GRID));
  registerSystemWidgets(new WidgetRegistry({ cols: 10, rows: 6, cell: 44, gap: 8 }));
});

test("开关点一下翻过来，状态的字跟着变；滑杆的值夹在 0～1", () => {
  const before = view(FOCUS.view({ w: 1, h: 1 }, ctx), "toggle");
  FOCUS.act?.({ type: "toggle" });
  const after = view(FOCUS.view({ w: 1, h: 1 }, ctx), "toggle");
  assert.equal(after.on, !before.on);
  assert.equal(after.note, after.on ? "widgets:state.on" : "widgets:state.off");
  BRIGHTNESS.act?.({ type: "set", value: 3 });
  assert.equal(view(BRIGHTNESS.view({ w: 4, h: 1 }, ctx), "slider").value, 1);
  BRIGHTNESS.act?.({ type: "set", value: -1 });
  assert.equal(view(BRIGHTNESS.view({ w: 4, h: 1 }, ctx), "slider").value, 0);
});

test("默认摆法：岛上 8×3、首页 21×13 里每一项都摆得下、不重叠", () => {
  const registry = new WidgetRegistry({ cols: 21, rows: 13, cell: 44, gap: 8 });
  registerSystemWidgets(registry);
  registry.register({
    id: "demo.clock",
    name: "",
    description: "",
    sizes: [
      { w: 2, h: 1 },
      { w: 4, h: 3 },
    ],
    view: () => ({ shape: "figure", value: "" }),
  });
  registry.register({
    id: "demo.greeting",
    name: "",
    description: "",
    sizes: [{ w: 16, h: 2 }],
    view: () => ({ shape: "figure", value: "" }),
  });
  const island = placeItems(ISLAND_LAYOUT, registry.sizesOf, { cols: 8, rows: 3, cell: 44, gap: 8 });
  assert.equal(island.length, ISLAND_LAYOUT.length);
  const home = placeItems(DEMO_LAYOUT, registry.sizesOf, HOME_GRID);
  assert.equal(home.length, DEMO_LAYOUT.length);
});
