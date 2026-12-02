import path from "node:path";
import { BrowserWindow, screen } from "electron";
import type { CardWindows } from "../modules/plugins/desktop.ts";

/**
 * 插件的桌面卡片（docs/adr-010-歌词插件.md §5，参考图二那种）：透明、无框、置顶、所有桌面空间都看得见。
 * 和固定到桌面的面板（pin-window.ts）不同：没有抬头、没有底色，外框和拖动条由页面
 * （client 的 ?view=desktop）画得很淡，插件自己的页面嵌在里面，样子全由插件定。
 * 不做点击穿透：卡片上有按钮。
 */

/** 离屏幕右下角多远；再开一张往左上错开一点 */
const MARGIN = 24;
const STEP = 28;

export function desktopCardWindows(): CardWindows & { all(): BrowserWindow[] } {
  const wins = new Map<string, BrowserWindow>();
  const here = import.meta.dirname;
  return {
    open(key, plugin, card, size, onGone) {
      const area = screen.getPrimaryDisplay().workArea;
      const offset = wins.size * STEP;
      const win = new BrowserWindow({
        x: area.x + area.width - size.width - MARGIN - offset,
        y: area.y + area.height - size.height - MARGIN - offset,
        width: size.width,
        height: size.height,
        show: false,
        frame: false,
        transparent: true,
        hasShadow: false,
        resizable: false,
        fullscreenable: false,
        minimizable: false,
        maximizable: false,
        title: "Deskmate",
        webPreferences: {
          preload: path.join(here, "../preload/index.cjs"),
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
        },
      });
      // floating 一档：盖在普通窗口上，不盖系统的菜单栏和通知（和 pin-window 一样）
      win.setAlwaysOnTop(true, "floating");
      win.setVisibleOnAllWorkspaces(true);
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      win.webContents.on("will-navigate", (event) => event.preventDefault());
      wins.set(key, win);
      // 不抢焦点：开一张桌面卡片不该把主人正在打字的窗口挤到后面
      win.once("ready-to-show", () => win.showInactive());
      win.on("closed", () => {
        if (wins.get(key) === win) wins.delete(key);
        onGone();
      });
      void win.loadFile(path.join(here, "../../client/index.html"), {
        query: { view: "desktop", plugin, card },
      });
    },
    close(key) {
      wins.get(key)?.close();
    },
    focus(key) {
      const win = wins.get(key);
      win?.showInactive();
    },
    resize(key, size) {
      const win = wins.get(key);
      if (!win || win.isDestroyed()) return;
      const cur = win.getBounds();
      const area = screen.getDisplayMatching(cur).workArea;
      // 保持窗口中心大致不动，同时夹在当前屏幕工作区里，放大时不会冲出屏外
      const cx = cur.x + cur.width / 2;
      const cy = cur.y + cur.height / 2;
      const x = Math.round(
        Math.min(
          Math.max(cx - size.width / 2, area.x + MARGIN),
          Math.max(area.x + MARGIN, area.x + area.width - size.width - MARGIN),
        ),
      );
      const y = Math.round(
        Math.min(
          Math.max(cy - size.height / 2, area.y + MARGIN),
          Math.max(
            area.y + MARGIN,
            area.y + area.height - size.height - MARGIN,
          ),
        ),
      );
      win.setBounds({ x, y, width: size.width, height: size.height }, true);
    },
    all: () => [...wins.values()].filter((w) => !w.isDestroyed()),
  };
}
