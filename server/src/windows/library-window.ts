import path from "node:path";
import { BrowserWindow, screen, type BrowserWindow as Win } from "electron";

/**
 * 组件库窗口（product.md 第 48 条：「组件库最好是一个单独的窗口」）：进编辑时开，退出编辑时关；
 * 直接关掉它也算编辑完了（onClosed）。没有系统标题栏，置顶在普通窗口之上，摆在客户端窗口右边，
 * 空闲时先建好藏着，进出编辑只是露出来、藏起来（第一次现建会卡一帧），
 * 右边放不下就往里挪。大小照测试客户端（470 × 640）。
 */
const SIZE = { width: 470, height: 640 };
const MIN = { width: 400, height: 360 };
const GAP = 12;

export function libraryWindow(opts: {
  background(): string;
  /** 本机接口的地址（和客户端一样从这里载页面）；还没起好是 undefined */
  base(): string | undefined;
  beside(): Win | undefined;
  onClosed(): void;
  /** 正在退出 app：这时关窗就是真关，不藏 */
  quitting(): boolean;
}) {
  let win: Win | undefined;
  /** 正在露出来（进编辑了）：预热结束时别把它藏回去 */
  let opening = false;
  const here = import.meta.dirname;

  /**
   * 先建好、藏着（空闲时调）：第一次进编辑时才建窗口，那一帧卡到 146ms（审查实测）；
   * 预先建好，进编辑只是挪位置、露出来。
   */
  const prepare = (): Win => {
    if (win && !win.isDestroyed()) return win;
    const created = new BrowserWindow({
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
    created.webContents.on("will-navigate", (event) => event.preventDefault());
    // 主人用 ⌘W 之类关掉它：藏起来，算编辑完了；退出 app 时才真关
    created.on("close", (event) => {
      if (opts.quitting()) return;
      event.preventDefault();
      created.hide();
      opts.onClosed();
    });
    created.on("closed", () => {
      if (win === created) win = undefined;
    });
    // 和客户端一样从本机接口载页面，不用 file://：同一个站点就和客户端共用一个渲染进程，
    // 客户端关久了两个窗口一起销毁，整个进程退掉、内存全还；挂在灵动岛那个进程里的话，
    // 窗口销毁了进程还在，占过的内存还不回去（adr-035 补记 2026-12-18）
    const base = opts.base();
    if (base) void created.loadURL(`${base}/index.html?view=library`);
    else
      void created.loadFile(path.join(here, "../../client/index.html"), {
        query: { view: "library" },
      });
    // 预热：建好还不够，第一次 show() 显卡要建画面，那一帧仍卡到 121ms（审查第三轮实测）。
    // 载好后全透明、不收点击地露一下再藏；之后真进编辑时露出来就是热的
    created.webContents.once("did-finish-load", () => {
      if (created.isDestroyed() || created.isVisible()) return;
      created.setOpacity(0);
      created.setIgnoreMouseEvents(true);
      created.showInactive();
      setTimeout(() => {
        if (created.isDestroyed()) return;
        // 预热这段时间里主人已经进了编辑：别把它藏回去
        if (!opening) created.hide();
        created.setIgnoreMouseEvents(false);
        created.setOpacity(1);
      }, 400);
    });
    win = created;
    return created;
  };

  return {
    prepare: () => void prepare(),
    open(): void {
      opening = true;
      const w = prepare();
      // 每次露出来时摆到客户端窗口右边，右边放不下就往里挪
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
      w.setBounds({
        x,
        y: Math.max(b?.y ?? area.y + 60, area.y + GAP),
        ...SIZE,
      });
      if (w.webContents.isLoading()) w.once("ready-to-show", () => w.show());
      else w.show();
    },
    close(): void {
      opening = false;
      if (win && !win.isDestroyed()) win.hide();
    },
    /** 客户端关久了（adr-035 §5.4）：藏着的组件库也销毁，省下它占的内存；下次客户端开了再预热 */
    retire(): void {
      if (!win || win.isDestroyed() || win.isVisible() || opening) return;
      const w = win;
      win = undefined;
      w.destroy();
    },
    get: () => (win && !win.isDestroyed() ? win : undefined),
  };
}
