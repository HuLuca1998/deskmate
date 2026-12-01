import { useMemo } from "react";
import { usePlacements } from "../hooks/use-placements.ts";
import { HOME_GRID, type HomeItem } from "../panels/home/grid.ts";
import { registerPluginWidgets } from "../plugins/plugin-widgets.ts";
import { usePluginWidgets } from "../plugins/use-plugin-widgets.ts";
import { DEMO_LAYOUT, registerDemoWidgets } from "./demo-widgets.ts";
import { WidgetRegistry } from "./registry.ts";
import { registerSystemWidgets } from "./system/index.ts";

/**
 * 首页用的组件登记处（演示组件 + 系统组件 + 开着的插件的组件）和摆法。摆法存在主进程（placements 模块），
 * 没存过用默认的演示摆法。客户端窗口和固定在桌面的小窗口各自一份登记处，摆法是同一份。
 */
export function useHomeWidgets(): {
  registry: WidgetRegistry;
  layout: readonly HomeItem[];
  save(items: readonly HomeItem[]): void;
} {
  // 插件的组件（adr-009 §5）：开着的插件变了就换一个新的登记处，用登记处的地方（首页、组件库）按它重算
  const plugins = usePluginWidgets("home");
  const registry = useMemo(() => {
    const r = new WidgetRegistry(HOME_GRID);
    registerDemoWidgets(r);
    registerSystemWidgets(r);
    registerPluginWidgets(r, plugins);
    return r;
  }, [plugins]);
  const { items, save } = usePlacements("home", DEMO_LAYOUT);
  return { registry, layout: items, save };
}
