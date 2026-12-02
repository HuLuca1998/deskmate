import type { IconName, WidgetSpec } from "../registry.ts";

/** 入口里的几个 app：图标和名字（词条 widgets:apps.<id>） */
const APPS: readonly { id: string; icon: IconName }[] = [
  { id: "files", icon: "folder" },
  { id: "browser", icon: "globe" },
  { id: "terminal", icon: "terminal" },
  { id: "settings", icon: "settings" },
];

/**
 * 打开 app（product.md 第 57 条）：一排常用 app 的入口。现在只是样子，点了不打开任何东西。
 */
export const APP_LAUNCHER: WidgetSpec = {
  id: "system.apps",
  name: "widgets:apps.name",
  description: "widgets:apps.description",
  sizes: [
    { w: 2, h: 2 },
    { w: 4, h: 1 },
  ],
  stub: true,
  view: (_size, { t }) => ({
    shape: "launcher",
    items: APPS.map((app) => ({ ...app, label: t(`widgets:apps.${app.id}`) })),
  }),
  act() {
    // 占位：以后在这里经接口叫主进程打开对应的 app
  },
};

/** 电量：读数和一条进度。现在是写死的 82% */
export const BATTERY: WidgetSpec = {
  id: "system.battery",
  name: "widgets:battery.name",
  description: "widgets:battery.description",
  sizes: [
    { w: 1, h: 1 },
    { w: 2, h: 1 },
    { w: 2, h: 2 },
  ],
  stub: true,
  view: (_size, { t }) => ({
    shape: "meter",
    icon: "battery",
    label: t("widgets:battery.name"),
    value: 0.82,
    caption: t("widgets:battery.left", { hours: 6 }),
  }),
};
