import {
  app,
  type BrowserWindow,
  dialog,
  ipcMain,
  nativeTheme,
  screen,
  shell,
} from "electron";
import type { Channel } from "./contract/ipc.ts";
import { type Core, createCore } from "./core/create.ts";
import { startupFailureText } from "./i18n/startup.ts";
import { readBuildInfo } from "./modules/update/build-info.ts";
import { bundleOf } from "./modules/update/install.ts";
import { pickFolder } from "./shell/folders.ts";
import { macPermissions } from "./shell/permissions.ts";
import { keychainVault } from "./shell/vault.ts";
import { createDeskmateHome } from "./store/home.ts";
import { JsonFile } from "./store/json-file.ts";
import { installLogFile } from "./store/log-file.ts";
import { migrateLegacyUserData } from "./store/migrate.ts";
import { argValue, resolveRuntimeMode } from "./store/runtime-mode.ts";
import {
  applyColorMode,
  clientDir,
  createClientWindow,
  MIN_SIZE,
} from "./windows/client-window.ts";
import { createDeskWindows } from "./windows/desk-windows.ts";
import { desktopCardWindows } from "./windows/desktop-card-window.ts";
import { createSystemShell } from "./windows/system-shell.ts";
import { fitBounds, readBounds } from "./windows/window-bounds.ts";

/**
 * Electron 外壳（adr-030 §3）：装同一份 core（core/create.ts），再交进来只有桌面上才有的东西——
 * 客户端窗口、灵动岛、固定小窗、拖组件、插件的桌面卡片、菜单栏图标、钥匙串、系统权限、选文件夹框。
 * 关掉客户端窗口是收回灵动岛（app 还开着），退出走 ⌘Q。界面和命令行都经本机 HTTP 服务说话（adr-008），
 * Electron 跨进程消息只剩一条：把服务的地址和令牌交给 preload。
 *
 * 运行参数：
 *   --shots=<目录>  真客户端自查（会在桌面上出窗口，先问用户）：换主题、菜单三档、设置、窄宽两种尺寸，各存一张窗口画面后退出。
 *                   不读不写主人的存盘。--only=motion|edit|drop|permissions 只跑其中一段。
 *   --apply-update  自查：查到新版就直接更新并重启（配合 DESKMATE_UPDATE_API 指向本地造的发布服务，adr-006）。
 */

/**
 * 渲染进程按「站点」合并（adr-035 §5）：灵动岛、舞台、拖影、组件库、固定小窗、桌面卡片都是 file:// 的页，
 * 共用一个进程；客户端从本机服务（http://127.0.0.1）加载，单独一个，大页面算东西不卡岛的动画。
 * 插件页面的 sandbox iframe 不另起进程（IsolateSandboxedIframes）：不透明来源照样读不到主界面的令牌和存储；
 * 也不预留空的渲染进程（SpareRendererForSitePerProcess）。要在 app ready 之前设
 */
app.commandLine.appendSwitch("process-per-site");
/**
 * 画面合成交给 CPU，不用 GPU（adr-035 补记）。实测 1240×800 的客户端窗口一露出来，GPU 合成要 150～180MB
 * （整窗三缓冲加离屏合成，页面的模糊、阴影、圆角全去掉也只降到 146MB），开合几次涨到 350MB；
 * CPU 合成整个 GPU 进程 44～120MB。岛长成客户端的整屏形变量过帧：6 次开合丢 5～10 帧，
 * GPU 合成同样量是 7～22 帧；动画期间 CPU 18%（GPU 合成 15%），闲着 1.3%（2.2%）。
 */
app.commandLine.appendSwitch("disable-gpu-compositing");
app.commandLine.appendSwitch(
  "disable-features",
  "IsolateSandboxedIframes,SpareRendererForSitePerProcess",
);

const build = readBuildInfo(app.getAppPath(), process.env);
const mode = resolveRuntimeMode({
  argv: process.argv,
  env: process.env,
  packaged: build.packaged,
});
const shotsDir = mode.shotsDir;
if (mode.userDataDir) {
  // 开发态与自查态都用独立 userData：独立单实例锁、独立 Chromium 缓存，绝不和已安装的正式版冲突（product.md 第 87 条）
  app.setPath("userData", mode.userDataDir);
}
// 专属数据目录（adr-014、product.md 第 87 条）：正式版 ~/.deskmate/，开发态自动 ~/.deskmate-dev/，自查不落盘
if (mode.homeDir) {
  const home = createDeskmateHome(mode.homeDir);
  installLogFile(home.logsDir, app.getVersion());
  if (mode.migrateLegacy) migrateLegacyUserData(app.getPath("userData"), home);
} else installLogFile(undefined, app.getVersion());

let core: Core | undefined;
let client: BrowserWindow | undefined;
/** 客户端窗口的位置大小：关久了销毁后重建、下次启动都放回原处（product.md 第 152 条） */
let lastBounds: Electron.Rectangle | undefined;
/** 关久了销毁的客户端窗口重建并等它画好（start() 里装上） */
let rebuildClient = (): Promise<void> => Promise.resolve();
/** 客户端关上后多久销毁窗口，省下它的渲染进程和显存（adr-035 §5.4）；开着、正在开的不动 */
const CLIENT_RETIRE_MS = 60_000;
let retireTimer: ReturnType<typeof setTimeout> | undefined;
let desk: ReturnType<typeof createDeskWindows> | undefined;
let quitting = false;
/** 设置变了要同步的：窗口底色、灵动岛、开机启动和菜单 */
let onSettings = (): void => {};

/** 打开客户端：藏着就从岛上长出来（ClientMotion） */
const showClient = (): void => desk?.motion?.open();

/**
 * 退出。不只用 app.quit()：实测它只是「请每个窗口关闭」，有窗口会留下来（05-electron §6）。
 * core 先收服务和子进程，最后回到这里逐个销毁窗口再退。
 */
async function shutdown(): Promise<void> {
  if (quitting) return;
  quitting = true;
  if (core) await core.shutdown(0);
  else exitShell(0);
}

/** 客户端关上一分钟：记下位置、销毁窗口；下次点开从岛上重建（ClientMotion.open） */
function retireClient(): void {
  const win = client;
  if (!win || win.isDestroyed() || win.isVisible()) return;
  // 正好赶上主人在点开（舞台在长）：不动
  if (desk && desk.motion.current !== "closed") return;
  lastBounds = win.getBounds();
  client = undefined;
  win.destroy();
  desk?.retireLibrary();
}

/** core 收完以后（桌面那几扇窗它已经收了）：销毁客户端窗口，退进程 */
function exitShell(code: number): void {
  if (client && !client.isDestroyed()) client.destroy();
  // stdout 接到管道上时是攒着写的，直接退出会丢掉最后几行（自查的 FRAMES 实测丢过）：写完再退
  process.stdout.write("", () => app.exit(code));
}

async function start(): Promise<void> {
  const cards = desktopCardWindows();
  let clientOpen = false;
  let startHidden = false;
  let sysShell: ReturnType<typeof createSystemShell> | undefined;
  core = await createCore({
    version: app.getVersion(),
    build,
    homeDir: mode.homeDir,
    port: mode.portPlan,
    mode: "normal",
    dev: mode.kind === "dev",
    log: (line) => console.error(line),
    exit: (code) => {
      for (const win of cards.all()) win.destroy();
      sysShell?.stop();
      exitShell(code);
    },
    vault: keychainVault,
    folders: {
      pickFolder,
      reveal: (dir) => shell.showItemInFolder(dir),
      open: (dir) => shell.openPath(dir),
    },
    desktop: (deps) => {
      startHidden = !shotsDir && deps.settings.get().general.startHidden;
      desk = createDeskWindows({
        ...deps,
        allowIsland: mode.allowIsland,
        startHidden,
        client: () => client,
        base: () => core?.endpoint.base,
        rebuildClient: () => rebuildClient(),
        quitting: () => quitting,
        onClientVisibility: (open) => {
          clientOpen = open;
          sysShell?.syncDock();
          clearTimeout(retireTimer);
          // 自查要一直有窗口
          if (!open && !shotsDir)
            retireTimer = setTimeout(retireClient, CLIENT_RETIRE_MS);
        },
      });
      return desk;
    },
    cards,
    permissions: macPermissions,
    onSettings: (next) => {
      applyColorMode(next);
      onSettings();
    },
    updateBundle: build.packaged ? bundleOf(process.execPath) : null,
    // 客户端窗口从本机服务加载界面（和接口同源），见上面的进程合并
    webDir: clientDir(),
    allowDiscord: mode.allowDiscord,
    // 自查的代码（几千行）只在自查时加载：正式启动不解析它
    ...(shotsDir && !process.env.DESKMATE_CHAT_REAL
      ? {
          fakeLaunch: (await import("./testing/chat-agent.ts")).fakeChatLaunch,
        }
      : {}),
  });
  const { services, endpoint } = core;
  const { settings, ui, island } = services;
  clientOpen = !startHidden;
  if (!desk) throw new Error("desk windows not created");
  const windows = desk;

  sysShell = createSystemShell({
    packaged: build.packaged,
    selfCheck: Boolean(shotsDir),
    tooltip: mode.menubarTooltip,
    islandAllowed: mode.allowIsland,
    getSettings: () => settings.get(),
    toggleIsland: () =>
      settings.patch({ island: { enabled: !settings.get().island.enabled } }),
    isIslandVisible: () => island.isVisible(),
    openClient: showClient,
    openSettings: () => {
      showClient();
      ui.openSettings();
    },
    isClientOpen: () => clientOpen,
    getClient: () => client,
    closePanel: () => ui.closePanel(),
  });
  const sys = sysShell;
  onSettings = () => {
    windows.syncBackgrounds();
    island.sync();
    sys.syncDock();
    sys.syncGeneral();
    sys.syncMenu();
  };
  sys.syncGeneral();
  sys.syncMenu();
  // 系统权限：主人从系统设置回到 Deskmate（任一窗口拿到焦点）时再查一次
  app.on("browser-window-focus", () => services.permissions.refresh());

  if (mode.kind === "dev") {
    console.log(
      `DESKMATE_DEV_READY port=${core.port} home=${core.home?.root ?? "none"} island=${mode.allowIsland}`,
    );
  }
  const channel: Channel = "app:endpoint";
  ipcMain.handle(channel, () => endpoint);

  // 先定明暗再开窗口：窗口底色要按它取
  applyColorMode(settings.get());
  nativeTheme.on("updated", windows.syncBackgrounds);
  // 上次退出时窗口的位置大小（自查不落盘，每次都是默认大小）：放回现在的屏幕再用，屏幕换过也不会开到屏外
  const boundsFile = new JsonFile(core.home?.configDir, "window-v1.json");
  const saved = readBounds(boundsFile.read());
  lastBounds =
    saved &&
    fitBounds(
      saved,
      // 主屏排第一：上次那块屏不在了就放回主屏
      [screen.getPrimaryDisplay(), ...screen.getAllDisplays()].map(
        (d) => d.workArea,
      ),
      MIN_SIZE,
    );
  /** 建客户端窗口；since 给了是重建（关久了销毁过，adr-035 §5.4） */
  const buildClient = (since?: number): BrowserWindow => {
    const win = createClientWindow(
      settings.get(),
      endpoint.base,
      mode.windowTitle,
      { ...(lastBounds ? { bounds: lastBounds } : {}), since },
    );
    // 主人拖过、拉过就记下（JsonFile 200 毫秒合一次写，退出时落盘）；全屏、最小化时的不是他定的大小，不记
    const remember = (): void => {
      if (win.isFullScreen() || win.isMinimized()) return;
      lastBounds = win.getBounds();
      boundsFile.write(lastBounds);
    };
    win.on("resize", remember);
    win.on("move", remember);
    // 进全屏的过渡里可能记到半路的大小：进完了改记全屏之前的
    win.on("enter-full-screen", () => {
      lastBounds = win.getNormalBounds();
      boundsFile.write(lastBounds);
    });
    // 关掉客户端是收回灵动岛：窗口藏起来，app 还开着；退出走 ⌘Q（before-quit）
    win.on("close", (event) => {
      if (quitting) return;
      event.preventDefault();
      void windows.motion.close();
    });
    win.on("closed", () => {
      if (client === win) client = undefined;
    });
    client = win;
    return win;
  };
  rebuildClient = () => {
    if (client && !client.isDestroyed()) return Promise.resolve();
    // 重建期间发的「打开设置」「打开文件」这类指令：新页面从这条之后补收
    const win = buildClient(core?.events.lastSeq ?? 0);
    return new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        resolve();
      };
      // 画好第一帧再从岛上长出来；页面坏了也别让主人一直点不开
      const timer = setTimeout(done, 4_000);
      win.once("ready-to-show", done);
      win.once("closed", done);
    });
  };
  // 开机藏着（只开灵动岛）就先不建：主人第一次点开时再建（adr-035 §5.4）。自查要窗口
  if (!startHidden || shotsDir) buildClient();
  app.on("activate", showClient);

  core.start();
  if (process.argv.includes("--apply-update")) {
    const u = services.update;
    void u.check().then(() => {
      const state = u.apply();
      console.log(
        `UPDATE ${state.progress.phase} ${state.progress.error?.key ?? ""}`,
      );
    });
  }

  if (shotsDir && client) {
    const { runShots } = await import("./selfcheck/shots.ts");
    const path = await import("node:path");
    await runShots(
      client,
      {
        settings,
        ui,
        pins: services.pins,
        pinned: windows.pinned,
        islandWin: windows.islandWin(),
        motion: services.motion,
        placements: services.placements,
        islandLayout: () => island.getLayout(),
        permissions: services.permissions,
        plugins: services.plugins,
        streams: () =>
          (core?.events.streams("ws") ?? 0) +
          (core?.events.streams("sse") ?? 0),
        only: argValue(process.argv, "only"),
      },
      path.resolve(shotsDir),
    );
    void shutdown();
    return;
  }
  if (!startHidden) client?.once("ready-to-show", () => client?.show());
}

if (!mode.skipSingleInstanceLock && !app.requestSingleInstanceLock()) {
  // 已经开着一个了：把那个叫到前面来，这个直接退
  console.log("another instance holds the lock; exiting");
  app.exit(0);
} else {
  app.on("second-instance", showClient);
  // ⌘Q、Dock 菜单的退出都走同一条路
  app.on("before-quit", (event) => {
    event.preventDefault();
    void shutdown();
  });
  app.whenReady().then(() => {
    start().catch((err: unknown) => {
      console.error("DESKMATE_FAILED", err);
      // 以前只往控制台打一行就退：从访达双击的主人看到的是图标在 Dock 里跳两下然后消失，没有任何说明。
      // 弹一个系统对话框说出了什么错、日志在哪；core 已经起来的先让它收尾（不然 runtime.json 和起过的子进程成了残留）
      const text = startupFailureText(
        app.getLocale(),
        err instanceof Error ? err.message : String(err),
        mode.homeDir
          ? `${createDeskmateHome(mode.homeDir).logsDir}/main.log`
          : undefined,
      );
      // 自查（存截图那种）没人在看屏幕：对话框会一直挡着不退，不弹
      if (!shotsDir) dialog.showErrorBox(text.title, text.body);
      if (core) void core.shutdown(1).catch(() => app.exit(1));
      else app.exit(1);
    });
  });
}
