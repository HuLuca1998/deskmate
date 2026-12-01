import { useMemo } from "react";
import { usePlacements } from "../hooks/use-placements.ts";
import { HOME_GRID, type HomeItem } from "../panels/home/grid.ts";
import { DEMO_LAYOUT, registerDemoWidgets } from "./demo-widgets.ts";
import { WidgetRegistry } from "./registry.ts";
import { registerSystemWidgets } from "./system/index.ts";

/**
 * 首页用的组件登记处（演示组件 + 系统组件）和摆法。摆法存在主进程（placements 模块），
 * 没存过用默认的演示摆法。客户端窗口和固定在桌面的小窗口各自一份登记处，摆法是同一份。
 */
export function useHomeWidgets(): {
  registry: WidgetRegistry;
  layout: readonly HomeItem[];
  save(items: readonly HomeItem[]): void;
} {
  const registry = useMemo(() => {
    const r = new WidgetRegistry(HOME_GRID);
    registerDemoWidgets(r);
    registerSystemWidgets(r);
    return r;
  }, []);
  const { items, save } = usePlacements("home", DEMO_LAYOUT);
  return { registry, layout: items, save };
}
