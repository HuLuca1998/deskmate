import path from "node:path";
import { BrowserWindow, screen } from "electron";
import type { ClientOps, StageOps } from "../modules/stage/service.ts";

/**
 * 舞台：岛长成客户端、客户端缩回岛的动画画在这里（docs/rules/05-electron.md §1、§2）。
 * 盖满主屏、透明，**创建时就点击穿透，代码里没有任何地方把它切回接收点击**；不抢焦点；
 * 只在动画期间显示，卡住了由 ClientMotion 的看门狗收起。
 */
export function createStageWindow(): { win: BrowserWindow; ops: StageOps } {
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
  // 比岛低一级：形变的底块从岛的背后长出来，岛上的东西不会被盖住
  win.setAlwaysOnTop(true, "main-menu", 2);
  win.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  });
  win.setIgnoreMouseEvents(true);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  void win.loadFile(path.join(here, "../../client/index.html"), {
    query: { view: "stage" },
  });
  // 预热：页面载好后空着露一下再藏。第一次露出整屏透明窗口时显卡要建画面，
  // 不预热的话第一次关客户端只剩 5 帧（自查量到中位 93ms）。空页面、穿透，露这一下看不见也点不到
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

/** 客户端窗口交给 ClientMotion 的那几件事 */
export function clientOps(get: () => BrowserWindow | undefined): ClientOps {
  const alive = () => {
    const win = get();
    return win && !win.isDestroyed() ? win : undefined;
  };
  return {
    isShown: () => {
      const win = alive();
      return !!win && win.isVisible() && !win.isMinimized();
    },
    isFocused: () => alive()?.isFocused() ?? false,
    bounds: () => alive()?.getBounds() ?? { x: 0, y: 0, width: 0, height: 0 },
    show: (b) => {
      const win = alive();
      if (!win) return;
      if (win.isMinimized()) win.restore();
      if (b.width > 0) win.setBounds(b);
      win.show();
      win.focus();
    },
    hide: () => alive()?.hide(),
    focus: () => {
      alive()?.show();
      alive()?.focus();
    },
    capture: async () => {
      const win = alive();
      if (!win) return null;
      const image = await win.webContents.capturePage();
      if (image.isEmpty()) return null;
      // 缩回一倍图：Retina 上原图是四倍的像素，舞台头几帧上传、解码要多花时间（自查量到过 119ms 的长帧）。
      // 缩的过程里画面本来就在变小，一倍图看不出糊
      const small = image.resize({
        width: win.getBounds().width,
        quality: "good",
      });
      return `data:image/jpeg;base64,${small.toJPEG(80).toString("base64")}`;
    },
  };
}
