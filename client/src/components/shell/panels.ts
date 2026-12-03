import { House, type LucideIcon, Plug } from "lucide-react";

/**
 * 客户端里有哪些面板。整个窗口都是 dockview（product.md 第 35 条），菜单也是其中一个面板。
 * 自带首页与 MCP 管理；外来插件的菜单项在运行时加进来（下面的 pluginPanels）。
 * 面板的名字是词条（shell:panel.<id>），标签和菜单都按 id 现翻，不用 dockview 存下来的 title。
 */
export interface PanelMeta {
  id: string;
  icon: LucideIcon;
  /** 插件菜单项的面板：哪个插件、页面地址（plugins/use-plugin-panels.ts 按插件列表填） */
  plugin?: { id: string; src: string };
}

export const MENU_PANEL = "menu";

/** 能从菜单里打开的面板 */
export const CONTENT_PANELS: readonly PanelMeta[] = [
  { id: "home", icon: House },
  { id: "mcp", icon: Plug },
];

export const PANEL_IDS: readonly string[] = [MENU_PANEL, ...CONTENT_PANELS.map((p) => p.id)];

/**
 * 开着的插件的菜单项（docs/adr-009-外来插件与热安装.md §5）：插件随时会装、卸、开、关，
 * 所以不是静态表。plugins/use-plugin-panels.ts 按插件列表填进来，菜单、标签、固定的小窗口订着它。
 * loaded 为 false 时插件列表还没取到：这时别把认不出的插件面板当成「插件没了」收掉。
 */
let pluginPanels: { list: readonly PanelMeta[]; loaded: boolean } = { list: [], loaded: false };
const pluginListeners = new Set<() => void>();

const sameMeta = (a: PanelMeta, b: PanelMeta | undefined) =>
  a.id === b?.id && a.icon === b.icon && a.plugin?.id === b.plugin?.id && a.plugin?.src === b.plugin?.src;

export function setPluginPanels(list: readonly PanelMeta[]): void {
  // 和现在的一样就不通知：外面每次重画都会来填一次，别让菜单、标签跟着白画
  const old = pluginPanels;
  if (old.loaded && old.list.length === list.length && list.every((p, i) => sameMeta(p, old.list[i]))) return;
  pluginPanels = { list, loaded: true };
  for (const notify of pluginListeners) notify();
}

/** 给 useSyncExternalStore 用：变了通知、取现在的 */
export function subscribePluginPanels(notify: () => void): () => void {
  pluginListeners.add(notify);
  return () => pluginListeners.delete(notify);
}

export const getPluginPanels = () => pluginPanels;

export function panelMeta(id: string): PanelMeta | undefined {
  return CONTENT_PANELS.find((p) => p.id === id) ?? pluginPanels.list.find((p) => p.id === id);
}

/** 面板名字的词条键 */
export const panelTitleKey = (id: string) => `shell:panel.${id}`;
