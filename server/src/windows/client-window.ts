import path from "node:path";
import { BrowserWindow, nativeTheme, screen, shell } from "electron";
import type { Settings } from "../contract/settings.ts";
import { resolveTheme } from "../contract/theme/themes.ts";
import { isExternalHttpUrl } from "./external-url.ts";
import { logRenderer } from "./renderer-log.ts";

/**
 * 客户端窗口：不透明（product.md 第 40 条），没有单独的标题栏——
 * 贴着窗口上沿的那排面板标签栏就是标题栏（docs/rules/05-electron.md §4、06-ui.md §4）。
 */

/** 红绿灯的位置。标签栏高 44，红绿灯高约 14，y=15 正好竖着居中；横向和标签栏左边的留空（86）配套 */
const TRAFFIC_LIGHTS = { x: 18, y: 15 };
/** 窗口最小能缩到多大 */
export const MIN_SIZE = { width: 760, height: 520 };

/** 窗口底色。页面画出来之前看到的是它，所以设成当前主题的窗口底，免得闪一下白 */
export function windowBackground(settings: Settings): string {
  // 明暗交给系统的 nativeTheme（applyColorMode）；它说现在是深是浅，就取那一套
  const scheme = nativeTheme.shouldUseDarkColors ? "dark" : "light";
  return resolveTheme(settings.appearance.palette, scheme, settings.custom).bg;
}

/** 编好的界面在哪：主进程在 build/server/windows/ 下，界面在 build/client/（打进 .app 后相对位置一样） */
export function clientDir(): string {
  return path.join(import.meta.dirname, "../../client");
}

/** base：本机服务的地址。界面从那里加载，和接口同源；不和 file:// 的灵动岛这些挤一个渲染进程 */
export function createClientWindow(
  settings: Settings,
  base: string,
  title = "Deskmate",
  /**
   * bounds：上次的位置大小（重建、或上次退出时记下的，product.md 第 152 条），没有就按屏幕大小取默认；
   * since：重建时从哪条事件之后补收（重建期间发的「打开设置」这类指令）
   */
  again?: { bounds?: Electron.Rectangle; since?: number },
): BrowserWindow {
  const area = screen.getPrimaryDisplay().workArea;
  const width = Math.min(1240, Math.round(area.width * 0.82));
  const height = Math.min(800, Math.round(area.height * 0.86));
  // 编好的主进程在 build/server/windows/ 下；preload 在 build/server/preload/，界面在 build/client/。
  // 打进 .app 后是 Resources/app/server/… 和 Resources/app/client/…，相对位置一样（scripts/build-macos-app.sh）
  const here = import.meta.dirname;
  const win = new BrowserWindow({
    width: Math.max(MIN_SIZE.width, width),
    height: Math.max(MIN_SIZE.height, height),
    ...(again?.bounds && again.bounds.width > 0 ? again.bounds : {}),
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    show: false,
    title,
    titleBarStyle: "hidden",
    trafficLightPosition: TRAFFIC_LIGHTS,
    backgroundColor: windowBackground(settings),
    webPreferences: {
      preload: path.join(here, "../preload/index.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  // 页面里的 http(s) 外链（如本地服务地址、插件市场跳 GitHub）交给系统浏览器，不在 app 里开新窗口
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternalHttpUrl(url)) void shell.openExternal(url).catch(() => {});
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  logRenderer(win.webContents, "client");
  void win.loadURL(
    `${base}/index.html${again?.since === undefined ? "" : `?since=${again.since}`}`,
  );
  return win;
}

/**
 * 明暗：浅色 / 深色 / 跟随系统，直接交给 nativeTheme.themeSource。这样红绿灯、滚动条、
 * 页面里的 prefers-color-scheme 都跟着一起变，「跟随系统」也不用自己盯着系统的设置。
 */
export function applyColorMode(settings: Settings): void {
  nativeTheme.themeSource = settings.appearance.mode;
}
