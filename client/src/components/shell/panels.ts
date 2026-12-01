import type { IconName } from "../icons/icon-paths.ts";

/**
 * 客户端里有哪些面板。整个窗口都是 dockview（product.md 第 35 条），菜单也是其中一个面板。
 * 现在只有首页；会话、任务等业务面板以后由插件提供。
 */
export interface PanelMeta {
  id: string;
  title: string;
  icon: IconName;
}

export const MENU_PANEL = "menu";

/** 能从菜单里打开的面板 */
export const CONTENT_PANELS: readonly PanelMeta[] = [
  { id: "home", title: "首页", icon: "home" },
];

export const PANEL_IDS: readonly string[] = [
  MENU_PANEL,
  ...CONTENT_PANELS.map((p) => p.id),
];

export function panelMeta(id: string): PanelMeta | undefined {
  return CONTENT_PANELS.find((p) => p.id === id);
}
