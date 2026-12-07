import type { Language } from "../contract/settings.ts";

type MenuKey =
  | "open"
  | "showClient"
  | "showIsland"
  | "about"
  | "settings"
  | "hide"
  | "hideOthers"
  | "unhide"
  | "quit"
  | "edit"
  | "window"
  | "minimize"
  | "zoom"
  | "close"
  | "front";

/**
 * macOS 顶上的应用菜单和菜单栏图标的小菜单是主进程画的（不在界面里），它们的文字放这里，中英两份
 * （docs/rules/14-i18n.md：server 里只有这一处写给人看的文字，别处一律交键）。
 */
export const APP_MENU_LABELS: Record<
  "zh-CN" | "en-US",
  Record<string, string>
> & {
  "zh-CN": Record<MenuKey, string>;
  "en-US": Record<MenuKey, string>;
} = {
  "zh-CN": {
    open: "打开 Deskmate",
    showClient: "显示客户端",
    showIsland: "显示灵动岛",
    about: "关于 Deskmate",
    settings: "设置…",
    hide: "隐藏 Deskmate",
    hideOthers: "隐藏其他",
    unhide: "全部显示",
    quit: "退出 Deskmate",
    edit: "编辑",
    window: "窗口",
    minimize: "最小化",
    zoom: "缩放",
    close: "关闭",
    front: "全部置于顶层",
  },
  "en-US": {
    open: "Open Deskmate",
    showClient: "Show Client",
    showIsland: "Show Dynamic Island",
    about: "About Deskmate",
    settings: "Settings…",
    hide: "Hide Deskmate",
    hideOthers: "Hide Others",
    unhide: "Show All",
    quit: "Quit Deskmate",
    edit: "Edit",
    window: "Window",
    minimize: "Minimize",
    zoom: "Zoom",
    close: "Close",
    front: "Bring All to Front",
  },
};

export type MenuLabels = Record<MenuKey, string>;

/** 设置里的语言 → 用哪一份；跟随系统时看系统的语言（app.getLocale()） */
export function menuLabels(
  language: Language,
  systemLocale: string,
): MenuLabels {
  if (language === "en-US") return APP_MENU_LABELS["en-US"];
  if (language === "zh-CN") return APP_MENU_LABELS["zh-CN"];
  return systemLocale.toLowerCase().startsWith("zh")
    ? APP_MENU_LABELS["zh-CN"]
    : APP_MENU_LABELS["en-US"];
}
