import i18next from "i18next";
import { initReactI18next } from "react-i18next";
import enChat from "./locales/en-US/chat.json";
import enCommon from "./locales/en-US/common.json";
import enDispatch from "./locales/en-US/dispatch.json";
import enMcp from "./locales/en-US/mcp.json";
import enMessages from "./locales/en-US/messages.json";
import enPlugins from "./locales/en-US/plugins.json";
import enSettings from "./locales/en-US/settings.json";
import enShell from "./locales/en-US/shell.json";
import enTheme from "./locales/en-US/theme.json";
import enUpdate from "./locales/en-US/update.json";
import enWidgets from "./locales/en-US/widgets.json";
import zhChat from "./locales/zh-CN/chat.json";
import zhCommon from "./locales/zh-CN/common.json";
import zhDispatch from "./locales/zh-CN/dispatch.json";
import zhMcp from "./locales/zh-CN/mcp.json";
import zhMessages from "./locales/zh-CN/messages.json";
import zhPlugins from "./locales/zh-CN/plugins.json";
import zhSettings from "./locales/zh-CN/settings.json";
import zhShell from "./locales/zh-CN/shell.json";
import zhTheme from "./locales/zh-CN/theme.json";
import zhUpdate from "./locales/zh-CN/update.json";
import zhWidgets from "./locales/zh-CN/widgets.json";

/**
 * 多语言（docs/rules/14-i18n.md）：词条按模块分文件，中英两份同时写，键一一对上（make check 守）。
 * 组件里只写键：t("settings:title")，冒号前是模块（文件名）。
 * server 发来的话（错误码的 msg、更新进度）都在 messages 模块里，用 t(`messages:${键}`, 参数) 翻。
 * 加一个模块：两种语言各加一个 json，在这里两处登记。
 */
export const resources = {
  "zh-CN": {
    chat: zhChat,
    common: zhCommon,
    dispatch: zhDispatch,
    mcp: zhMcp,
    messages: zhMessages,
    plugins: zhPlugins,
    shell: zhShell,
    theme: zhTheme,
    settings: zhSettings,
    update: zhUpdate,
    widgets: zhWidgets,
  },
  "en-US": {
    chat: enChat,
    common: enCommon,
    dispatch: enDispatch,
    mcp: enMcp,
    messages: enMessages,
    plugins: enPlugins,
    shell: enShell,
    theme: enTheme,
    settings: enSettings,
    update: enUpdate,
    widgets: enWidgets,
  },
} as const;

export const i18n = i18next.createInstance();

void i18n.use(initReactI18next).init({
  resources,
  lng: "zh-CN",
  fallbackLng: "zh-CN",
  defaultNS: "common",
  interpolation: { escapeValue: false },
  returnNull: false,
});
