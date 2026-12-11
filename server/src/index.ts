import { app, type BrowserWindow, ipcMain, nativeTheme, shell } from "electron";
import type { Channel } from "./contract/ipc.ts";
import { type Core, createCore } from "./core/create.ts";
import { readBuildInfo } from "./modules/update/build-info.ts";
import { bundleOf } from "./modules/update/install.ts";
import { pickFolder } from "./shell/folders.ts";
import { macPermissions } from "./shell/permissions.ts";
import {
  clearPluginStorage,
  guardPluginPermissions,
  mountPluginProtocol,
  pluginHosts,
  registerPluginScheme,
} from "./shell/plugin-sandbox.ts";
import { keychainVault } from "./shell/vault.ts";
import { createDeskmateHome } from "./store/home.ts";
import { installLogFile } from "./store/log-file.ts";
import { migrateLegacyUserData } from "./store/migrate.ts";
import { argValue, resolveRuntimeMode } from "./store/runtime-mode.ts";
import { applyColorMode, createClientWindow } from "./windows/client-window.ts";
import { createDeskWindows } from "./windows/desk-windows.ts";
import { desktopCardWindows } from "./windows/desktop-card-window.ts";
import { createSystemShell } from "./windows/system-shell.ts";

/**
 * Electron 外壳（adr-030 §3）：装同一份 core（core/create.ts），再交进来只有桌面上才有的东西——
 * 客户端窗口、灵动岛、固定小窗、拖组件、插件的桌面卡片、菜单栏图标、钥匙串、系统权限、选文件夹框。
 * 关掉客户端窗口是收回灵动岛（app 还开着），退出走 ⌘Q。界面和命令行都经本机 HTTP 服务说话（adr-008），
 * Electron 跨进程消息只剩一条：把服务的地址和令牌交给 preload。
 *
 * 运行参数：
 *   --shots=<目录>  真客户端自查（会在桌面上出窗口，先问用户）：换主题、菜单三档、设置、窄宽两种尺寸，各存一张窗口画面后退出。
 *                   不读不写主人的存盘。--only=motion|edit|drop|permissions|plugins 只跑其中一段。
 *   --apply-update  自查：查到新版就直接更新并重启（配合 DESKMATE_UPDATE_API 指向本地造的发布服务，adr-006）。
 */

// 插件的协议要在 app ready 之前登记（adr-009 补记）
registerPluginScheme();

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

/** core 收完以后（桌面那几扇窗它已经收了）：销毁客户端窗口，退进程 */
function exitShell(code: number): void {
  if (client && !client.isDestroyed()) client.destroy();
  // stdout 接到管道上时是攒着写的，直接退出会丢掉最后几行（自查的 FRAMES 实测丢过）：写完再退
  process.stdout.write("", () => app.exit(code));
}

async function start(): Promise<void> {
  const hosts = pluginHosts((line) => console.error(line));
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
      for (const win of hosts.all()) win.destroy();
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
        quitting: () => quitting,
        onClientVisibility: (open) => {
          clientOpen = open;
          sysShell?.syncDock();
        },
      });
      return desk;
    },
    cards,
    permissions: macPermissions,
    pluginHosts: hosts,
    clearPluginStorage,
    onSettings: (next) => {
      applyColorMode(next);
      onSettings();
    },
    updateBundle: build.packaged ? bundleOf(process.execPath) : null,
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

  mountPluginProtocol(
    {
      service: services.plugins,
      state: services.pluginState,
      media: services.media,
      desktop: services.desktop,
      systemMonitor: services.systemMonitor,
      tools: services.mcp.hub,
    },
    services.workspace as NonNullable<typeof services.workspace>,
  );
  guardPluginPermissions();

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
  client = createClientWindow(settings.get(), mode.windowTitle);
  // 关掉客户端是收回灵动岛：窗口藏起来，app 还开着；退出走 ⌘Q（before-quit）
  client.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    void windows.motion.close();
  });
  client.on("closed", () => {
    client = undefined;
  });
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

  if (shotsDir) {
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
  if (!startHidden) client.once("ready-to-show", () => client?.show());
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
      app.exit(1);
    });
  });
}
