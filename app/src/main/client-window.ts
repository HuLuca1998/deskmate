import path from "node:path";
import { app, BrowserWindow, screen } from "electron";
import type { Settings } from "../settings/settings.ts";
import { resolveTheme } from "../theme/themes.ts";

/**
 * 客户端窗口：不透明（product.md 第 40 条），没有单独的标题栏——
 * 贴着窗口上沿的那排面板标签栏就是标题栏（docs/rules/05-electron.md §4、06-ui.md §4）。
 */

/** 红绿灯的位置。标签栏高 44，红绿灯高约 14，y=15 正好竖着居中；横向和标签栏左边的留空（86）配套 */
const TRAFFIC_LIGHTS = { x: 18, y: 15 };
const MIN_SIZE = { width: 760, height: 520 };

/** 窗口底色。页面画出来之前看到的是它，所以设成当前主题的窗口底，免得闪一下白 */
export function windowBackground(settings: Settings): string {
  return resolveTheme(settings.theme, settings.custom).bg;
}

export function createClientWindow(settings: Settings): BrowserWindow {
  const area = screen.getPrimaryDisplay().workArea;
  const width = Math.min(1240, Math.round(area.width * 0.82));
  const height = Math.min(800, Math.round(area.height * 0.86));
  const root = app.getAppPath();
  const win = new BrowserWindow({
    width: Math.max(MIN_SIZE.width, width),
    height: Math.max(MIN_SIZE.height, height),
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    show: false,
    title: "Deskmate",
    titleBarStyle: "hidden",
    trafficLightPosition: TRAFFIC_LIGHTS,
    backgroundColor: windowBackground(settings),
    webPreferences: {
      preload: path.join(root, "dist/node/preload/index.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  // 页面里的链接不在这个窗口里打开，也不开新窗口
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  void win.loadFile(path.join(root, "dist/renderer/index.html"));
  return win;
}
