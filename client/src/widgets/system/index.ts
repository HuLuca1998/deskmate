import type { WidgetRegistry } from "../registry.ts";
import { APP_LAUNCHER, BATTERY } from "./apps.ts";
import { BLUETOOTH, BRIGHTNESS, FOCUS, VOLUME, WIFI } from "./controls.ts";
import { MEDIA } from "./media.ts";

/**
 * 系统组件（product.md 第 57 条）：和 Deskmate 的业务无关、电脑本身就有的东西。
 * 现在都只是样子（用户 2026-12-01：「可以没有功能，光组件」），界面上标「占位」。
 */
export const SYSTEM_WIDGETS = [MEDIA, FOCUS, WIFI, BLUETOOTH, VOLUME, BRIGHTNESS, APP_LAUNCHER, BATTERY];

export function registerSystemWidgets(registry: WidgetRegistry): void {
  for (const spec of SYSTEM_WIDGETS) registry.register(spec);
}
