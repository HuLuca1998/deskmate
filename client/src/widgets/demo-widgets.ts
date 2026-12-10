import type { HomeItem } from "../panels/home/grid.ts";
import { CLOCK } from "./clock/clock.ts";
import { GREETING } from "./greeting/greeting.ts";
import type { WidgetRegistry } from "./registry.ts";

/**
 * 内建基础组件：问候、时钟（id 保留 demo.* 前缀以兼容已有存盘摆法）。
 * 其余能力由系统组件与外来插件提供（docs/adr-004-插件接口.md §8）。
 */

export function registerDemoWidgets(registry: WidgetRegistry): void {
  registry.register(GREETING);
  registry.register(CLOCK);
}

/**
 * 首页默认摆法：8×4 居中组合（问候 8×2 跨顶、时钟 4×2 与正在播放 4×2 并排对齐）。
 * 落在 21×13（客户端 1240×800 动态铺满为 19×14）的视觉居中区（x=6..14, y=4..8），
 * 四周留白留给主人按需拖入插件组件（product.md 第 51、126 条）。
 */
export const DEMO_LAYOUT: HomeItem[] = [
  { key: "greeting", widget: GREETING.id, x: 6, y: 4, w: 8, h: 2 },
  { key: "clock", widget: CLOCK.id, x: 6, y: 6, w: 4, h: 2 },
  { key: "media", widget: "system.media", x: 10, y: 6, w: 4, h: 2 },
];
