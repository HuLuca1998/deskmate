import { app, type BrowserWindow } from "electron";
import type { ClientOps, StageOps } from "../modules/stage/service.ts";
import { idleGc } from "./idle-gc.ts";
import { createOverlayWindow } from "./overlay-window.ts";

/**
 * 舞台：岛长成客户端、客户端缩回岛的动画画在这里。整屏、永远穿透（overlay-window.ts）；
 * 排在岛下面一级，形变的底块从岛的背后长出来。只在动画期间显示，卡住了由 ClientMotion 的看门狗收起。
 */
export function createStageWindow(): { win: BrowserWindow; ops: StageOps } {
  return createOverlayWindow("stage", 2, true);
}

/** 客户端窗口交给 ClientMotion 的那几件事 */
export function clientOps(
  get: () => BrowserWindow | undefined,
  /** 窗口关久了销毁了：重建并等它画好（index.ts） */
  rebuild?: () => Promise<void>,
): ClientOps {
  const collectLater = idleGc();
  const alive = () => {
    const win = get();
    return win && !win.isDestroyed() ? win : undefined;
  };
  return {
    ...(rebuild ? { missing: () => !alive(), prepare: rebuild } : {}),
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
      app.focus({ steal: true });
      win.show();
      win.focus();
    },
    hide: () => alive()?.hide(),
    focus: () => {
      app.focus({ steal: true });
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
      const shot = `data:image/jpeg;base64,${small.toJPEG(80).toString("base64")}`;
      collectLater();
      return shot;
    },
  };
}
