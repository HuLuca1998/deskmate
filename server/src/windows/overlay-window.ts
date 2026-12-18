import path from "node:path";
import { BrowserWindow, screen } from "electron";
import type { Rect } from "../contract/island.ts";

/** 预热、还缓冲时露的那一小块 */
const SMALL = { width: 64, height: 64 };
/** 藏起来这么久还没再用：缩成一小块露一下，把大的画面缓冲还掉 */
const RELEASE_AFTER_MS = 1_000;

export interface OverlayOps {
  /** 主屏 */
  bounds(): Rect;
  /** 摆到 area 再露出来；不给就盖满主屏（影子层） */
  show(area?: Rect): void;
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
  /** 藏起来后把画面缓冲还掉（舞台用；页面要在藏之前清空） */
  release = false,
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
  /** 正在用（show 了还没 hide） */
  let inUse = false;
  let flash: ReturnType<typeof setTimeout> | undefined;
  /**
   * 缩成一小块、空着露一下再藏。画面合成交给 CPU 后，每个窗口按自己的大小留几块画面缓冲，
   * 藏起来也不还；露一下小的，缓冲就换成小的（adr-035 补记）。空页面、穿透，看不见也点不到
   */
  const flashSmall = (holdMs: number) => {
    if (win.isDestroyed() || inUse) return;
    win.setBounds({ ...bounds(), ...SMALL });
    win.showInactive();
    flash = setTimeout(() => {
      if (!win.isDestroyed() && !inUse) win.hide();
    }, holdMs);
  };
  // 预热：页面载好后露一下再藏。第一次露出透明窗口时要建画面，
  // 不预热的话第一次用只剩几帧（自查量到中位 93ms）
  win.webContents.once("did-finish-load", () => flashSmall(400));
  return {
    win,
    ops: {
      bounds,
      show: (area) => {
        if (win.isDestroyed()) return;
        clearTimeout(flash);
        inUse = true;
        win.setBounds(area ?? bounds());
        win.showInactive();
      },
      hide: () => {
        if (win.isDestroyed()) return;
        inUse = false;
        win.hide();
        clearTimeout(flash);
        if (release)
          flash = setTimeout(() => flashSmall(150), RELEASE_AFTER_MS);
      },
    },
  };
}
