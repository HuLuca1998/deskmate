import { useMemo } from "react";
import { HOME_GRID, type HomeItem } from "../panels/home/grid.ts";
import { DEMO_LAYOUT, registerDemoWidgets } from "./demo-widgets.ts";
import { WidgetRegistry } from "./registry.ts";
import { registerSystemWidgets } from "./system/index.ts";

/** 首页用的组件登记处和摆法（演示组件 + 系统组件）。客户端窗口和固定在桌面的小窗口各自一份 */
export function useHomeWidgets(): { registry: WidgetRegistry; layout: readonly HomeItem[] } {
  return useMemo(() => {
    const registry = new WidgetRegistry(HOME_GRID);
    registerDemoWidgets(registry);
    registerSystemWidgets(registry);
    return { registry, layout: DEMO_LAYOUT };
  }, []);
}
