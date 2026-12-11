import fs from "node:fs";
import path from "node:path";
import { app, Menu, nativeImage, Tray } from "electron";
import type { MenuLabels } from "../i18n/app-menu.ts";

/**
 * 图标文件：make build 时由 scripts/icons.swift 画到 build/icons，打进 .app 后在 Resources/app/icons，
 * 和编好的主进程文件的相对位置不变（docs/rules/11-assets.md §7）。没画出来就返回 undefined。
 */
export function iconFile(name: string): string | undefined {
  const file = path.join(import.meta.dirname, "../../icons", name);
  return fs.existsSync(file) ? file : undefined;
}

/** 留着引用：Tray 被回收了，菜单栏上的图标就没了 */
let tray: Tray | undefined;

export interface MenubarActions {
  openClient: () => void;
  toggleIsland: () => void;
  islandEnabled: boolean;
  /** 开发态未显式带 --island 时置灰，避免误盖住正式版灵动岛 */
  islandToggleAllowed?: boolean;
  openSettings: () => void;
  tooltip?: string;
}

/**
 * 菜单栏图标：单色模板图，系统按菜单栏深浅自动反色（11-assets.md §5）。
 * 点它弹一个小菜单：显示客户端、显示灵动岛勾选开关、设置、退出（product.md 第 86 条）。
 * 语言或灵动岛开关变了再调一次，重建菜单。图标没画出来时什么都不挂，app 照常能用。
 */
export function installMenubar(
  labels: MenuLabels,
  actions: MenubarActions,
): void {
  const tip = actions.tooltip ?? "Deskmate";
  if (!tray) {
    const file = iconFile("menubarTemplate.png");
    if (!file) return;
    // 同目录的 menubarTemplate@2x.png 会被一起读进来，Retina 屏用它
    const image = nativeImage.createFromPath(file);
    image.setTemplateImage(true);
    tray = new Tray(image);
  }
  tray.setToolTip(tip);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: labels.showClient, click: actions.openClient },
      {
        label: labels.showIsland,
        type: "checkbox",
        checked:
          actions.islandToggleAllowed === false ? false : actions.islandEnabled,
        enabled: actions.islandToggleAllowed !== false,
        click: actions.toggleIsland,
      },
      { type: "separator" },
      { label: labels.settings, click: actions.openSettings },
      { type: "separator" },
      { role: "quit", label: labels.quit },
    ]),
  );
}

/** 隐藏系统顶部菜单栏里的 Deskmate 图标（通用设置「隐藏菜单栏图标」） */
export function removeMenubar(): void {
  if (!tray) return;
  tray.destroy();
  tray = undefined;
}

/**
 * 同步 macOS 程序坞 Dock 图标显隐（product.md 第 86 条）：
 * 仅在状态真的变化时调 app.dock.show/hide；开发态恢复显示时重新套上 Deskmate 的 Dock 图标。
 */
export function createDockIconSync(packaged: boolean): (show: boolean) => void {
  const devIcon = packaged ? undefined : iconFile("app-icon.png");
  let shown: boolean | undefined;
  if (devIcon) app.dock?.setIcon(devIcon);
  return (want) => {
    if (!app.dock || shown === want) return;
    shown = want;
    if (want) {
      void app.dock.show().then(() => {
        if (devIcon) app.dock?.setIcon(devIcon);
      });
    } else {
      app.dock.hide();
    }
  };
}
