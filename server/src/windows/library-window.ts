import path from "node:path";
import { BrowserWindow, screen, type BrowserWindow as Win } from "electron";

/**
 * 组件库窗口（product.md 第 48 条：「组件库最好是一个单独的窗口」）：进编辑时开，退出编辑时关；
 * 直接关掉它也算编辑完了（onClosed）。没有系统标题栏，置顶在普通窗口之上，摆在客户端窗口右边，
 * 右边放不下就往里挪。大小照测试客户端（470 × 640）。
 */
const SIZE = { width: 470, height: 640 };
const MIN = { width: 400, height: 360 };
const GAP = 12;

export function libraryWindow(opts: {
  background(): string;
  beside(): Win | undefined;
  onClosed(): void;
}) {
  let win: Win | undefined;
  const here = import.meta.dirname;
  return {
    open(): void {
      if (win && !win.isDestroyed()) {
        win.show();
        return;
      }
      const area = screen.getPrimaryDisplay().workArea;
      const beside = opts.beside();
      const b =
        beside && !beside.isDestroyed() && beside.isVisible()
          ? beside.getBounds()
          : undefined;
      const x = Math.min(
        b ? b.x + b.width + GAP : area.x + area.width,
        area.x + area.width - SIZE.width - GAP,
      );
      const created = new BrowserWindow({
        x,
        y: Math.max(b?.y ?? area.y + 60, area.y + GAP),
        ...SIZE,
        minWidth: MIN.width,
        minHeight: MIN.height,
        show: false,
        frame: false,
        alwaysOnTop: true,
        fullscreenable: false,
        minimizable: false,
        title: "Deskmate",
        backgroundColor: opts.background(),
        webPreferences: {
          preload: path.join(here, "../preload/index.cjs"),
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
        },
      });
      created.setAlwaysOnTop(true, "floating");
      created.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      created.webContents.on("will-navigate", (event) =>
        event.preventDefault(),
      );
      created.once("ready-to-show", () => created.show());
      created.on("closed", () => {
        if (win === created) win = undefined;
        opts.onClosed();
      });
      void created.loadFile(path.join(here, "../../client/index.html"), {
        query: { view: "library" },
      });
      win = created;
    },
    close(): void {
      const w = win;
      win = undefined;
      if (w && !w.isDestroyed()) w.close();
    },
    get: () => (win && !win.isDestroyed() ? win : undefined),
  };
}
