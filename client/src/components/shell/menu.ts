import { MENU_MODES, MENU_WIDTH, type MenuMode } from "../../../../server/src/contract/settings.ts";
import { LIGHTS_END, topbarFixedEnd } from "../../lib/platform-rules.ts";

/**
 * 菜单三档的尺寸规矩（product.md 第 46 条）：
 * 图标加文字那一档可以拖宽，最宽占窗口宽度的 20%；只有图标那一档宽度固定；隐藏就是没有。
 */

/** 只有图标那一档的宽度 */
export const MENU_RAIL = 60;
/** 图标加文字那一档最宽占窗口宽度的多少（用户定的：20%） */
export const MENU_MAX_SHARE = 0.2;
export { LIGHTS_END, topbarFixedEnd };
/**
 * 客户端里顶部栏最左边固定区域的右边缘（红绿灯 86 + 切换菜单 28 + 空 6 = 120）；
 * 浏览器里按 platform-rules 的 topbarFixedEnd("web") 算，不留红绿灯空白。
 */
export const TOPBAR_FIXED_END = topbarFixedEnd("desktop");

/** 图标加文字那一档现在最宽能到多少；窗口太窄时也不比最小宽度小 */
export function menuMax(windowWidth: number): number {
  return Math.max(MENU_WIDTH.min, Math.round(windowWidth * MENU_MAX_SHARE));
}

/** 某一档在当前窗口宽度下该多宽。hidden 是 0 */
export function menuWidthFor(mode: MenuMode, savedWidth: number, windowWidth: number): number {
  if (mode === "hidden") return 0;
  if (mode === "icons") return MENU_RAIL;
  return Math.min(menuMax(windowWidth), Math.max(MENU_WIDTH.min, savedWidth));
}

/** 左上角那个按钮：三档轮着换——图标加文字 → 只有图标 → 隐藏 → 图标加文字 */
export function nextMenuMode(mode: MenuMode): MenuMode {
  const index = MENU_MODES.indexOf(mode);
  return MENU_MODES[(index + 1) % MENU_MODES.length] ?? "full";
}
