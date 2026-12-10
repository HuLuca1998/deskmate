import assert from "node:assert/strict";
import { test } from "node:test";
import { isRetiredWidget } from "../../../../server/src/contract/placements.ts";
import { HOME_GRID, placeItems } from "../../panels/home/grid.ts";
import { CLOCK } from "../clock/clock.ts";
import { DEMO_LAYOUT, registerDemoWidgets } from "../demo-widgets.ts";
import { ISLAND_LAYOUT } from "../island-widgets.ts";
import { WidgetRegistry } from "../registry.ts";
import { registerSystemWidgets, SYSTEM_WIDGETS } from "./index.ts";
import { MEDIA } from "./media.ts";

test("系统组件：只留真能用的 system. 组件，不含已下线占位项，登记得进首页和岛上的格子", () => {
  assert.ok(SYSTEM_WIDGETS.length >= 1);
  assert.ok(SYSTEM_WIDGETS.some((s) => s.id === MEDIA.id));
  for (const spec of SYSTEM_WIDGETS) {
    assert.match(spec.id, /^system\./);
    assert.equal(isRetiredWidget(spec.id), false, `${spec.id} 不得在已下线表里`);
  }
  registerSystemWidgets(new WidgetRegistry(HOME_GRID));
  registerSystemWidgets(new WidgetRegistry({ cols: 10, rows: 6, cell: 44, gap: 8 }));
});

test("默认摆法：岛上与首页 21×13 里每一项都是真组件、摆得下、不重叠", () => {
  const homeReg = new WidgetRegistry(HOME_GRID);
  registerDemoWidgets(homeReg);
  registerSystemWidgets(homeReg);
  const home = placeItems(DEMO_LAYOUT, homeReg.sizesOf, HOME_GRID);
  assert.equal(home.length, DEMO_LAYOUT.length);
  for (const item of DEMO_LAYOUT) {
    assert.equal(isRetiredWidget(item.widget), false, item.widget);
  }

  const islandReg = new WidgetRegistry({ cols: 10, rows: 6, cell: 44, gap: 8 });
  registerSystemWidgets(islandReg);
  islandReg.register(CLOCK);
  const island = placeItems(ISLAND_LAYOUT, islandReg.sizesOf, { cols: 8, rows: 3, cell: 44, gap: 8 });
  assert.equal(island.length, ISLAND_LAYOUT.length);
  for (const item of ISLAND_LAYOUT) {
    assert.equal(isRetiredWidget(item.widget), false, item.widget);
  }
});
