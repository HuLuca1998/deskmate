import path from "node:path";
import { BrowserWindow, screen, shell } from "electron";
import type { PinWindows } from "../modules/pins/service.ts";
import { isExternalHttpUrl } from "./external-url.ts";

/**
 * 固定到桌面的小窗口（product.md 第 42、59 条）：没有系统标题栏，置顶，所有桌面空间都看得见。
 * 装的是同一份界面，地址里带 ?pin=<面板>，页面就只画那一个面板和一条能拖的抬头。
 * 它和客户端一样经本机接口取数据、收推送，主题和设置自动跟着变。
 */

/**
 * 默认大小：首页整页是 21 × 13 格（1084 × 668），660 宽时缩到约 0.6，字还看得清（440 宽时缩到 0.4，实测看不清）；
 * 格子区高 409，加上 36 的抬头
 */
const SIZE = { width: 660, height: 445 };
const MIN = { width: 300, height: 220 };
/** 离屏幕右上角多远；再开一个往左下错开一点，免得叠在一起 */
const MARGIN = 24;
const STEP = 28;

export function pinWindows(background: () => string): PinWindows & {
  all(): BrowserWindow[];
  get(panel: string): BrowserWindow | undefined;
} {
  const wins = new Map<string, BrowserWindow>();
  const here = import.meta.dirname;
  return {
    open(panel, onGone) {
      const area = screen.getPrimaryDisplay().workArea;
      const offset = wins.size * STEP;
      const win = new BrowserWindow({
        x: area.x + area.width - SIZE.width - MARGIN - offset,
        y: area.y + MARGIN + offset,
        ...SIZE,
        minWidth: MIN.width,
        minHeight: MIN.height,
        show: false,
        frame: false,
        alwaysOnTop: true,
        fullscreenable: false,
        minimizable: false,
        title: "Deskmate",
        backgroundColor: background(),
        webPreferences: {
          preload: path.join(here, "../preload/index.cjs"),
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
        },
      });
      // floating 一档：盖在普通窗口上，不盖系统的菜单栏和通知
      win.setAlwaysOnTop(true, "floating");
      win.setVisibleOnAllWorkspaces(true);
      win.webContents.setWindowOpenHandler(({ url }) => {
        if (isExternalHttpUrl(url))
          void shell.openExternal(url).catch(() => {});
        return { action: "deny" };
      });
      win.webContents.on("will-navigate", (event) => event.preventDefault());
      wins.set(panel, win);
      win.once("ready-to-show", () => win.show());
      win.on("closed", () => {
        wins.delete(panel);
        onGone();
      });
      void win.loadFile(path.join(here, "../../client/index.html"), {
        query: { pin: panel },
      });
    },
    close(panel) {
      wins.get(panel)?.close();
    },
    focus(panel) {
      const win = wins.get(panel);
      win?.show();
      win?.focus();
    },
    all: () => [...wins.values()].filter((w) => !w.isDestroyed()),
    get: (panel) => wins.get(panel),
  };
}
