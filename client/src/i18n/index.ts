import i18next from "i18next";
import { initReactI18next } from "react-i18next";
import enCommon from "./locales/en-US/common.json";
import enSettings from "./locales/en-US/settings.json";
import enShell from "./locales/en-US/shell.json";
import enTheme from "./locales/en-US/theme.json";
import enUpdate from "./locales/en-US/update.json";
import enWidgets from "./locales/en-US/widgets.json";
import zhCommon from "./locales/zh-CN/common.json";
import zhSettings from "./locales/zh-CN/settings.json";
import zhShell from "./locales/zh-CN/shell.json";
import zhTheme from "./locales/zh-CN/theme.json";
import zhUpdate from "./locales/zh-CN/update.json";
import zhWidgets from "./locales/zh-CN/widgets.json";

/**
 * 多语言（docs/rules/14-i18n.md）：词条按模块分文件，中英两份同时写，键一一对上（make check 守）。
 * 组件里只写键：t("settings:title")，冒号前是模块（文件名）。
 * 加一个模块：两种语言各加一个 json，在这里两处登记。
 */
export const resources = {
  "zh-CN": {
    common: zhCommon,
    shell: zhShell,
    theme: zhTheme,
    settings: zhSettings,
    update: zhUpdate,
    widgets: zhWidgets,
  },
  "en-US": {
    common: enCommon,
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
