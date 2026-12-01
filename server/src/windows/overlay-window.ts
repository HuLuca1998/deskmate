import path from "node:path";
import { BrowserWindow, screen } from "electron";
import type { Rect } from "../contract/island.ts";

export interface OverlayOps {
  bounds(): Rect;
  show(): void;
  hide(): void;
}

/**
 * 盖满主屏的透明覆盖窗口：形变舞台、拖动影子层都用它（docs/rules/05-electron.md §1、§2 ★）。
 * **创建时就点击穿透，代码里没有任何地方把它切回接收点击**；不抢焦点；只在用的时候显示，
 * 什么时候藏、卡住了怎么兜底，由用它的那一方管（舞台 2.5 秒看门狗，影子层松手 0.2 秒、不动 10 秒）。
 * level：在 main-menu 档里排第几（岛是 3，舞台 2：形变的底块从岛背后长出来；影子层 4：拖到岛上时盖在岛上面）。
 */
export function createOverlayWindow(
  view: string,
  level: number,
): { win: BrowserWindow; ops: OverlayOps } {
  const here = import.meta.dirname;
  const bounds = () => screen.getPrimaryDisplay().bounds;
  const win = new BrowserWindow({
    ...bounds(),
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
    enableLargerThanScreen: true,
    type: "panel",
    webPreferences: {
      preload: path.join(here, "../preload/index.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.setAlwaysOnTop(true, "main-menu", level);
  win.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  });
  win.setIgnoreMouseEvents(true);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  void win.loadFile(path.join(here, "../../client/index.html"), {
    query: { view },
  });
  // 预热：页面载好后空着露一下再藏。第一次露出整屏透明窗口时显卡要建画面，
  // 不预热的话第一次用只剩几帧（自查量到中位 93ms）。空页面、穿透，露这一下看不见也点不到
  win.webContents.once("did-finish-load", () => {
    if (win.isDestroyed()) return;
    win.showInactive();
    setTimeout(() => {
      if (!win.isDestroyed()) win.hide();
    }, 400);
  });
  return {
    win,
    ops: {
      bounds,
      show: () => {
        if (win.isDestroyed()) return;
        win.setBounds(bounds());
        win.showInactive();
      },
      hide: () => {
        if (!win.isDestroyed()) win.hide();
      },
    },
  };
}
