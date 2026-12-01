import { House, type LucideIcon } from "lucide-react";

/**
 * 客户端里有哪些面板。整个窗口都是 dockview（product.md 第 35 条），菜单也是其中一个面板。
 * 现在只有首页；会话、任务等业务面板以后由插件提供。
 * 面板的名字是词条（shell:panel.<id>），标签和菜单都按 id 现翻，不用 dockview 存下来的 title。
 */
export interface PanelMeta {
  id: string;
  icon: LucideIcon;
}

export const MENU_PANEL = "menu";

/** 能从菜单里打开的面板 */
export const CONTENT_PANELS: readonly PanelMeta[] = [{ id: "home", icon: House }];

export const PANEL_IDS: readonly string[] = [MENU_PANEL, ...CONTENT_PANELS.map((p) => p.id)];

export function panelMeta(id: string): PanelMeta | undefined {
  return CONTENT_PANELS.find((p) => p.id === id);
}

/** 面板名字的词条键 */
export const panelTitleKey = (id: string) => `shell:panel.${id}`;
