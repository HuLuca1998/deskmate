import { useMemo } from "react";
import { ISLAND_CELL, ISLAND_GRID_LIMITS } from "../../../server/src/contract/island.ts";
import type { HomeItem } from "../panels/home/grid.ts";
import { registerPluginWidgets } from "../plugins/plugin-widgets.ts";
import { CLOCK } from "./clock/clock.ts";
import { WidgetRegistry, type WidgetSpec } from "./registry.ts";
import { registerSystemWidgets } from "./system/index.ts";

/**
 * 灵动岛上的组件（product.md 第 31、49 条：和首页同一套组件，岛上有自己的格子）。
 * 拖到岛上摆还没做，先用这一套默认摆法；格子比设置的列数行数大的，摆不下的自然不显示。
 */
export const ISLAND_LAYOUT: HomeItem[] = [
  { key: "media", widget: "system.media", x: 0, y: 0, w: 4, h: 2 },
  { key: "focus", widget: "system.focus", x: 4, y: 0, w: 1, h: 1 },
  { key: "wifi", widget: "system.wifi", x: 5, y: 0, w: 1, h: 1 },
  { key: "battery", widget: "system.battery", x: 6, y: 0, w: 2, h: 1 },
  { key: "bluetooth", widget: "system.bluetooth", x: 4, y: 1, w: 1, h: 1 },
  { key: "clock", widget: CLOCK.id, x: 5, y: 1, w: 2, h: 1 },
  { key: "volume", widget: "system.volume", x: 0, y: 2, w: 4, h: 1 },
  { key: "apps", widget: "system.apps", x: 4, y: 2, w: 4, h: 1 },
];

const NO_PLUGINS: readonly WidgetSpec[] = [];

/**
 * plugins：插件的组件里能上岛的（plugins/use-plugin-widgets.ts，页面组件上不了岛，adr-009 §5）。
 * 由岛的页面交进来，不在这里取：这个文件的摆法要给 node 跑的测试用，取插件要连接口和词条，测试里没有
 */
export function useIslandWidgets(plugins: readonly WidgetSpec[] = NO_PLUGINS): WidgetRegistry {
  return useMemo(() => {
    // 登记时按岛上能设的最大格子查尺寸；实际摆的时候再按设置的列数行数收
    const registry = new WidgetRegistry({
      cols: ISLAND_GRID_LIMITS.maxCols,
      rows: ISLAND_GRID_LIMITS.maxRows,
      cell: ISLAND_CELL.cell,
      gap: ISLAND_CELL.gap,
    });
    registerSystemWidgets(registry);
    registry.register(CLOCK);
    registerPluginWidgets(registry, plugins);
    return registry;
  }, [plugins]);
}
