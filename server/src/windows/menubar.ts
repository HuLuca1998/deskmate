import fs from "node:fs";
import path from "node:path";
import { Menu, nativeImage, Tray } from "electron";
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

/**
 * 菜单栏图标：团子的模板图，系统按菜单栏深浅自动反色（11-assets.md §5）。
 * 点它弹一个小菜单：打开客户端、设置、退出。菜单栏的面板（product.md 第 20、31 条）还没设计，做出来之前先这样。
 * 语言变了再调一次，按新语言重建菜单。图标没画出来时什么都不挂，app 照常能用。
 */
export function installMenubar(
  labels: MenuLabels,
  actions: { openClient: () => void; openSettings: () => void },
): void {
  if (!tray) {
    const file = iconFile("menubarTemplate.png");
    if (!file) return;
    // 同目录的 menubarTemplate@2x.png 会被一起读进来，Retina 屏用它
    const image = nativeImage.createFromPath(file);
    image.setTemplateImage(true);
    tray = new Tray(image);
    tray.setToolTip("Deskmate");
  }
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: labels.open, click: actions.openClient },
      { label: labels.settings, click: actions.openSettings },
      { type: "separator" },
      { role: "quit", label: labels.quit },
    ]),
  );
}

/** 隐藏系统顶部菜单栏里的团子图标（通用设置「隐藏菜单栏图标」） */
export function removeMenubar(): void {
  if (!tray) return;
  tray.destroy();
  tray = undefined;
}
