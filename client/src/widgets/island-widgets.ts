import { useMemo } from "react";
import { ISLAND_CELL, ISLAND_GRID_LIMITS } from "../../../server/src/contract/island.ts";
import type { HomeItem } from "../panels/home/grid.ts";
import { registerPluginWidgets } from "../plugins/plugin-widgets.ts";
import { CLOCK } from "./clock/clock.ts";
import { WidgetRegistry, type WidgetSpec } from "./registry.ts";
import { registerSystemWidgets } from "./system/index.ts";

/**
 * 灵动岛默认摆法（product.md 第 31、49、126 条）：默认 6×2 满铺（正在播放 4×2 + 时钟 2×2），
 * 零空洞且宽度（328px）自然覆盖有刘海 MacBook 收起态宽度（308px）。装插件后可随时调大行列数。
 */
export const ISLAND_LAYOUT: HomeItem[] = [
  { key: "media", widget: "system.media", x: 0, y: 0, w: 4, h: 2 },
  { key: "clock", widget: CLOCK.id, x: 4, y: 0, w: 2, h: 2 },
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
