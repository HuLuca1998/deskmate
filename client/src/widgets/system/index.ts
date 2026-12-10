import type { WidgetRegistry } from "../registry.ts";
import { MEDIA } from "./media.ts";

/**
 * 系统组件（product.md 第 57、126 条）：只保留接上真功能的系统组件（正在播放）。
 * 其余系统能力以后接上真数据源再一个个加回来。
 */
export const SYSTEM_WIDGETS = [MEDIA];

export function registerSystemWidgets(registry: WidgetRegistry): void {
  for (const spec of SYSTEM_WIDGETS) registry.register(spec);
}
