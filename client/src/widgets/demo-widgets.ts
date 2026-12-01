import type { HomeItem } from "../panels/home/grid.ts";
import { CLOCK } from "./clock/clock.ts";
import { GREETING } from "./greeting/greeting.ts";
import type { WidgetRegistry } from "./registry.ts";

/**
 * 演示组件：只为把「组件登记 → 按格子摆 → 等比缩放」这条路走通，和业务无关。
 * 每个组件一个目录（widgets/<名>/），这里只负责登记和给出演示摆法。
 * 真正的组件以后由插件提供（docs/adr-004-插件接口.md §8）。
 */

export function registerDemoWidgets(registry: WidgetRegistry): void {
  registry.register(GREETING);
  registry.register(CLOCK);
}

/**
 * 首页的演示摆法。格子是 21×13，往里收一点（product.md 第 51 条：四周空出来的格子留给主人自己加）。
 * 摆法由谁来定（AI 按工作状态换、主人钉住）还没做，见 adr-004 §11。
 */
export const DEMO_LAYOUT: HomeItem[] = [
  { key: "greeting", widget: GREETING.id, x: 2, y: 1, w: 16, h: 2 },
  { key: "clock", widget: CLOCK.id, x: 2, y: 3, w: 4, h: 3 },
  { key: "clock-small", widget: CLOCK.id, x: 6, y: 3, w: 2, h: 1 },
  // 系统组件（widgets/system/）：现在只是样子
  { key: "focus", widget: "system.focus", x: 6, y: 4, w: 1, h: 1 },
  { key: "wifi", widget: "system.wifi", x: 7, y: 4, w: 1, h: 1 },
  { key: "media", widget: "system.media", x: 8, y: 3, w: 4, h: 2 },
  { key: "battery", widget: "system.battery", x: 12, y: 3, w: 2, h: 2 },
  { key: "bluetooth", widget: "system.bluetooth", x: 14, y: 3, w: 2, h: 1 },
  { key: "volume", widget: "system.volume", x: 2, y: 6, w: 4, h: 1 },
  { key: "brightness", widget: "system.brightness", x: 6, y: 6, w: 4, h: 1 },
  { key: "apps", widget: "system.apps", x: 10, y: 6, w: 4, h: 1 },
];
