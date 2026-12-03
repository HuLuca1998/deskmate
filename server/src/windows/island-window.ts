import path from "node:path";
import { BrowserWindow, screen } from "electron";
import type { Rect } from "../contract/island.ts";
import type { IslandWindow, ScreenInfo } from "../modules/island/service.ts";

/**
 * 灵动岛的窗口（docs/rules/05-electron.md §1、§2、§4）：透明、无边框、不抢焦点，压进菜单栏那一行。
 * 它是唯一会接收点击的覆盖窗口：只比岛大一圈；平时点击穿透，鼠标在岛上时（页面报过来）才接收。
 * 就算穿透的状态出了错，也只影响屏幕顶部正中这一小块。
 */
export function createIslandWindow(
  rect: Rect,
  initialVisible = true,
): {
  win: BrowserWindow;
  control: IslandWindow;
} {
  const here = import.meta.dirname;
  let ready = false;
  let visible = initialVisible;
  const win = new BrowserWindow({
    ...rect,
    frame: false,
    transparent: true,
    hasShadow: false,
    show: false,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    roundedCorners: false,
    fullscreenable: false,
    // 测试客户端的 island-placement 量出来的：没有它，macOS 会把窗口推到菜单栏下沿
    enableLargerThanScreen: true,
    type: "panel",
    webPreferences: {
      preload: path.join(here, "../preload/index.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // 岛一直在，窗口在后台也要照常画动画
      backgroundThrottling: false,
    },
  });
  // 比菜单栏高三级：压在菜单栏上，又不盖住系统级的界面；所有桌面空间、全屏的 app 上都在
  win.setAlwaysOnTop(true, "main-menu", 3);
  win.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  });
  // 平时穿透；forward 让页面照样收到鼠标移动，好自己判断鼠标进没进岛
  win.setIgnoreMouseEvents(true, { forward: true });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  void win.loadFile(path.join(here, "../../client/index.html"), {
    query: { view: "island" },
  });
  win.once("ready-to-show", () => {
    ready = true;
    if (visible && !win.isDestroyed()) win.showInactive();
  });
  return {
    win,
    control: {
      setBounds: (r) => {
        if (!win.isDestroyed()) win.setBounds(r);
      },
      setInteractive: (inside) => {
        if (!win.isDestroyed())
          win.setIgnoreMouseEvents(!inside, { forward: true });
      },
      setVisible: (next) => {
        visible = next;
        if (win.isDestroyed() || !ready) return;
        if (next) {
          win.showInactive();
        } else {
          win.setIgnoreMouseEvents(true, { forward: true });
          win.hide();
        }
      },
    },
  };
}

/** 岛摆在主屏上 */
export function primaryScreen(): ScreenInfo {
  const d = screen.getPrimaryDisplay();
  return { bounds: d.bounds, workArea: d.workArea, internal: d.internal };
}
