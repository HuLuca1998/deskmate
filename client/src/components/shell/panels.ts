import { Bot, House, type LucideIcon, MessagesSquare } from "lucide-react";
import type { SessionStatus } from "../../../../server/src/contract/chat/views.ts";

/**
 * 客户端里有哪些面板。整个窗口都是 dockview（product.md 第 35 条），菜单也是其中一个面板。
 * 自带首页；外来插件的菜单项与对话面板在运行时加进来（pluginPanels、chatPanels）。
 * 面板的名字通常是词条（shell:panel.<id>），对话面板除外（直接显示对话标题）。
 */
export interface PanelMeta {
  id: string;
  icon: LucideIcon;
  /** 插件菜单项的面板：哪个插件、页面地址、出错态（plugins/use-plugin-panels.ts 按插件列表填） */
  plugin?: { id: string; src: string; error?: { reason?: string; retryAt?: number } };
  /** 对话面板：对应哪个对话、当前标题与状态（panels/chat/use-chat-panels.ts 按对话清单填） */
  chat?: { sessionId: string; title: string; status: SessionStatus };
}

export const MENU_PANEL = "menu";

/** 能从菜单里打开的面板 */
export const CONTENT_PANELS: readonly PanelMeta[] = [
  { id: "home", icon: House },
  { id: "roles", icon: Bot },
];

/** 不在菜单里列、从别处打开的面板：「对话」页从侧栏项目区的「查看全部」进 */
export const SESSIONS_PANEL = "sessions";
const OTHER_PANELS: readonly PanelMeta[] = [{ id: SESSIONS_PANEL, icon: MessagesSquare }];

export const PANEL_IDS: readonly string[] = [MENU_PANEL, ...[...CONTENT_PANELS, ...OTHER_PANELS].map((p) => p.id)];

/**
 * 开着的插件的菜单项（docs/adr-009-外来插件与热安装.md §5）：插件随时会装、卸、开、关，
 * 所以不是静态表。plugins/use-plugin-panels.ts 按插件列表填进来，菜单、标签、固定的小窗口订着它。
 * loaded 为 false 时插件列表还没取到：这时别把认不出的插件面板当成「插件没了」收掉。
 */
let pluginPanels: { list: readonly PanelMeta[]; loaded: boolean } = { list: [], loaded: false };
const pluginListeners = new Set<() => void>();

const sameMeta = (a: PanelMeta, b: PanelMeta | undefined) =>
  a.id === b?.id &&
  a.icon === b.icon &&
  a.plugin?.id === b.plugin?.id &&
  a.plugin?.src === b.plugin?.src &&
  Boolean(a.plugin?.error) === Boolean(b.plugin?.error) &&
  a.plugin?.error?.reason === b.plugin?.error?.reason &&
  a.plugin?.error?.retryAt === b.plugin?.error?.retryAt &&
  a.chat?.sessionId === b.chat?.sessionId &&
  a.chat?.title === b.chat?.title &&
  a.chat?.status === b.chat?.status;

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

/**
 * 动态对话面板表（docs/adr-017-对话与项目.md）：与插件面板同一套机制。
 * loaded 为 false 时对话清单还没取到，不收掉重启前留下的对话面板。
 */
let chatPanels: { list: readonly PanelMeta[]; loaded: boolean } = { list: [], loaded: false };
const chatListeners = new Set<() => void>();

export function setChatPanels(list: readonly PanelMeta[]): void {
  const old = chatPanels;
  if (old.loaded && old.list.length === list.length && list.every((p, i) => sameMeta(p, old.list[i]))) return;
  chatPanels = { list, loaded: true };
  for (const notify of chatListeners) notify();
}

export function subscribeChatPanels(notify: () => void): () => void {
  chatListeners.add(notify);
  return () => chatListeners.delete(notify);
}

export const getChatPanels = () => chatPanels;

export function panelMeta(id: string): PanelMeta | undefined {
  return (
    CONTENT_PANELS.find((p) => p.id === id) ??
    OTHER_PANELS.find((p) => p.id === id) ??
    pluginPanels.list.find((p) => p.id === id) ??
    chatPanels.list.find((p) => p.id === id)
  );
}

/** 面板名字的词条键 */
export const panelTitleKey = (id: string) => `shell:panel.${id}`;
