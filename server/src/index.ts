import os from "node:os";
import path from "node:path";
import {
  app,
  type BrowserWindow,
  ipcMain,
  nativeTheme,
  screen,
  shell,
} from "electron";
import { createAgentStack } from "./agent-stack.ts";
import type { Chat } from "./chat/electron.ts";
import type { Endpoint } from "./contract/checks.ts";
import type { Channel } from "./contract/ipc.ts";
import { islandLayout } from "./contract/island.ts";
import { EventHub } from "./http/events-hub.ts";
import { mountAll } from "./http/mount.ts";
import { removeRuntime, writeRuntime } from "./http/runtime-file.ts";
import { createApiServer, listenPlan, newToken } from "./http/server.ts";
import type { createMcp } from "./mcp/electron.ts";
import { startNowPlaying } from "./media/start.ts";
import { AppService } from "./modules/app/service.ts";
import { DiagService } from "./modules/diag/service.ts";
import type { DiscordService } from "./modules/discord/service.ts";
import { DockService } from "./modules/dock/service.ts";
import { DragService } from "./modules/drag/service.ts";
import type { EnvironmentService } from "./modules/environment/service.ts";
import { IslandService } from "./modules/island/service.ts";
import type { MediaService } from "./modules/media/service.ts";
import { PermissionService } from "./modules/permissions/service.ts";
import { macPermissions } from "./modules/permissions/system.ts";
import { PetService } from "./modules/pet/service.ts";
import { PinService } from "./modules/pins/service.ts";
import { PlacementService } from "./modules/placements/service.ts";
import { DesktopCards } from "./modules/plugins/desktop.ts";
import { settleWithin } from "./modules/plugins/restart.ts";
import { PluginService } from "./modules/plugins/service.ts";
import { PluginState } from "./modules/plugins/state.ts";
import { SettingsService } from "./modules/settings/service.ts";
import { ClientMotion, clientControls } from "./modules/stage/service.ts";
import { StorageService } from "./modules/storage/service.ts";
import { SystemMonitorService } from "./modules/system-monitor/service.ts";
import { UiService } from "./modules/ui/service.ts";
import { readBuildInfo } from "./modules/update/build-info.ts";
import { bundleOf } from "./modules/update/install.ts";
import { Updater } from "./modules/update/updater.ts";
import { wireWorkspace } from "./modules/workspace/wire.ts";
import {
  guardPluginPermissions,
  pluginHosts,
  registerPluginScheme,
} from "./plugins/electron.ts";
import { systemGit } from "./plugins/git.ts";
import { createDeskmateHome } from "./store/home.ts";
import { JsonFile } from "./store/json-file.ts";
import { installLogFile } from "./store/log-file.ts";
import { migrateLegacyUserData } from "./store/migrate.ts";
import { argValue, resolveRuntimeMode } from "./store/runtime-mode.ts";
import { MacSystemCollector } from "./system-monitor/collector.ts";
import {
  applyColorMode,
  createClientWindow,
  windowBackground,
} from "./windows/client-window.ts";
import { desktopCardWindows } from "./windows/desktop-card-window.ts";
import { createIslandWindow, primaryScreen } from "./windows/island-window.ts";
import { libraryWindow } from "./windows/library-window.ts";
import { createOverlayWindow } from "./windows/overlay-window.ts";
import { pinWindows } from "./windows/pin-window.ts";
import { clientOps, createStageWindow } from "./windows/stage-window.ts";
import { createSystemShell } from "./windows/system-shell.ts";

/**
 * 主进程入口：客户端窗口、灵动岛、固定到桌面的小窗口、菜单栏图标；菜单栏的面板、内核与插件都还没有。
 * 关掉客户端窗口是收回灵动岛（app 还开着），退出走 ⌘Q。
 * 界面和命令行都经本机 HTTP 服务和推送流跟这里说话（docs/rules/15-api.md、adr-008）；
 * Electron 跨进程消息只剩一条：把服务的地址和令牌交给 preload。
 *
 * 运行参数：
 *   --shots=<目录>  自查：换主题、菜单三档、设置、窄宽两种尺寸，各存一张窗口画面后退出。
 *                   不读不写主人的存盘，用一个临时的用户数据目录。
 *   --only=motion   和 --shots 一起用：只量客户端缩回岛、再长出来（三轮）。
 *   --only=edit     和 --shots 一起用：用真的鼠标事件走一遍首页编辑（拖动、弹回、拿掉）。
 *   --only=drop     和 --shots 一起用：从组件库拖到首页、灵动岛，以及岛放不下时被拒。
 *   --only=permissions 和 --shots 一起用：设置里的「权限」，和缺权限时的申请弹窗。
 *   --only=plugins  和 --shots 一起用：装一个真插件，看组件库分组名、停用后的淡格子、影子层。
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
  // 开发态（~/.deskmate-dev/electron-user-data）与自查态都用独立 userData：
  // 独立单实例锁、独立 Chromium 缓存，绝不和已安装的正式版 App 冲突（product.md 第 87 条）
  app.setPath("userData", mode.userDataDir);
}

let client: BrowserWindow | undefined;
let islandWin: BrowserWindow | undefined;
let stageWin: BrowserWindow | undefined;
let motion: ClientMotion | undefined;
let library: ReturnType<typeof libraryWindow> | undefined;
let dragWin: BrowserWindow | undefined;
let drag: DragService | undefined;
let pinned: ReturnType<typeof pinWindows> | undefined;
let updater: Updater | undefined;
let plugins: PluginService | undefined;
let media: MediaService | undefined;
let discord: DiscordService | undefined;
let pet: PetService | undefined;
let systemMonitor: SystemMonitorService | undefined;
let mcp: ReturnType<typeof createMcp> | undefined;
let chat: Chat | undefined;
let environment: EnvironmentService | undefined;
let cards: ReturnType<typeof desktopCardWindows> | undefined;
let pluginState: PluginState | undefined;
let hosts: ReturnType<typeof pluginHosts> | undefined;
let runtimeFile: string | undefined;
let stopServer: (() => void) | undefined;
let stopSystemShell: (() => void) | undefined;
let workspace: ReturnType<typeof wireWorkspace> | undefined;
let quitting = false;
// 专属数据目录（docs/adr-014、product.md 第 87 条）：正式版 ~/.deskmate/，开发态自动 ~/.deskmate-dev/，自查不落盘
const home = mode.homeDir ? createDeskmateHome(mode.homeDir) : undefined;
installLogFile(home?.logsDir, app.getVersion());
if (home && mode.migrateLegacy) {
  migrateLegacyUserData(app.getPath("userData"), home);
}
const settingsFile = new JsonFile(home?.configDir, "settings.json");
const dockFile = new JsonFile(home?.configDir, "dock.json");
const placementsFile = new JsonFile(home?.configDir, "placements.json");
const pluginsFile = new JsonFile(home?.pluginsDir, "registry.json");
const discordFile = new JsonFile(home?.configDir, "discord.json");
const petLinkagesFile = new JsonFile(home?.configDir, "pet-linkages.json");

/**
 * 退出。不只用 app.quit()：测试客户端里实测它只是「请每个窗口关闭」，
 * 有窗口会留下来（docs/rules/05-electron.md §6）。先把存盘写掉、关服务、删 runtime.json，再逐个销毁窗口。
 */
async function shutdown(): Promise<void> {
  if (quitting) return;
  quitting = true;
  // 先把存盘落下去：等插件收尾最多 3.5 秒，这期间被强杀（关机、强制退出）也不丢 200ms 合批里的改动
  JsonFile.flushAll();
  await settleWithin(async () => plugins?.stopAll(), 3500);
  // 插件收尾时可能又写了东西：再落一遍
  JsonFile.flushAll();
  pluginState?.flush();
  pet?.stop();
  systemMonitor?.stop();
  workspace?.dispose();
  chat?.shutdown();
  environment?.stop();
  mcp?.service.stopAll();
  discord?.stop();
  media?.stop();
  for (const win of hosts?.all() ?? []) win.destroy();
  for (const win of cards?.all() ?? []) win.destroy();
  updater?.stop();
  stopSystemShell?.();
  stopServer?.();
  removeRuntime(runtimeFile);
  for (const win of pinned?.all() ?? []) win.destroy();
  motion?.stop();
  if (islandWin && !islandWin.isDestroyed()) islandWin.destroy();
  if (stageWin && !stageWin.isDestroyed()) stageWin.destroy();
  library?.get()?.destroy();
  drag?.stop();
  if (dragWin && !dragWin.isDestroyed()) dragWin.destroy();
  if (client && !client.isDestroyed()) client.destroy();
  // stdout 接到管道上时是攒着写的，直接退出会丢掉最后几行（自查的 FRAMES 实测丢过）：写完再退
  process.stdout.write("", () => app.exit(0));
}

/** 窗口底色跟着主题：页面画出来之前、拖动改大小时露出来的就是它 */
let syncBackgrounds = (): void => {};
/** 灵动岛的设置变了：重新摆 */
let syncIsland = (): void => {};
/** 通用运行设置变了：同步开机启动、保持在线 */
let syncGeneral = (): void => {};

/** 打开客户端：藏着就从岛上长出来（ClientMotion） */
const showClient = (): void => motion?.open();

async function start(): Promise<void> {
  const events = new EventHub();
  const settings = new SettingsService(settingsFile, events, (next) => {
    applyColorMode(next);
    syncBackgrounds();
    syncIsland();
    syncGeneral();
    pet?.syncGlobalEnabled();
  });
  let islandVisible = () => mode.allowIsland && settings.get().island.enabled;
  const startHidden = !shotsDir && settings.get().general.startHidden;
  let clientOpen = !startHidden;
  const ui = new UiService(events);
  const sysShell = createSystemShell({
    packaged: build.packaged,
    selfCheck: Boolean(shotsDir),
    tooltip: mode.menubarTooltip,
    islandAllowed: mode.allowIsland,
    getSettings: () => settings.get(),
    toggleIsland: () =>
      settings.patch({ island: { enabled: !settings.get().island.enabled } }),
    isIslandVisible: () => islandVisible(),
    openClient: showClient,
    openSettings: () => {
      showClient();
      ui.openSettings();
    },
    isClientOpen: () => clientOpen,
    getClient: () => client,
    closePanel: () => ui.closePanel(),
  });
  stopSystemShell = sysShell.stop;
  syncGeneral = sysShell.syncGeneral;
  syncGeneral();
  updater = new Updater({
    currentVersion: app.getVersion(),
    build,
    cacheDir: home?.updatesCacheDir,
    // 开发态跑的是 node_modules 里的 Electron.app，那不是我们的包：只认打包脚本打出来的
    bundle: build.packaged ? bundleOf(process.execPath) : null,
    arch: process.arch,
    onChange: (state) => events.publish("update.changed", state),
    quit: () => void shutdown(),
  });
  const placements = new PlacementService(placementsFile, events);
  // 进编辑开组件库窗口、退出编辑关掉；直接关掉组件库窗口也算编辑完了（product.md 第 48 条）
  library = libraryWindow({
    background: () => windowBackground(settings.get()),
    beside: () => client,
    onClosed: () => {
      if (!quitting) ui.setEditing(false);
    },
    quitting: () => quitting,
  });
  // 空闲时先把组件库窗口建好藏着：第一次进编辑时不用现建（现建那一帧卡到 146ms）
  setTimeout(() => library?.prepare(), 2_000);
  ui.onEditing = (editing) => {
    island.setEditing(editing);
    if (editing) library?.open();
    else library?.close();
  };
  pinned = pinWindows(() => windowBackground(settings.get()));
  const pins = new PinService(events, pinned);
  const islandSetup = createIslandWindow(
    islandLayout(primaryScreen(), settings.get().island).window,
    mode.allowIsland && settings.get().island.enabled,
  );
  islandWin = islandSetup.win;
  islandWin.on("closed", () => {
    islandWin = undefined;
  });
  const stageSetup = createStageWindow();
  stageWin = stageSetup.win;
  const island = new IslandService(events, {
    screen: primaryScreen,
    settings: () => settings.get().island,
    visible: () => mode.allowIsland && settings.get().island.enabled,
    window: islandSetup.control,
    ...clientControls(() => motion),
  });
  islandVisible = () => island.isVisible();
  // 客户端的开和关：岛长成客户端、客户端缩回岛（舞台上画，contract/stage.ts）
  motion = new ClientMotion(
    events,
    {
      client: clientOps(() => client),
      stage: stageSetup.ops,
      island: () => {
        const win =
          islandWin && !islandWin.isDestroyed()
            ? islandWin.getBounds()
            : { x: 0, y: 0 };
        const { rest } = island.getLayout();
        return { ...rest, x: win.x + rest.x, y: win.y + rest.y };
      },
      islandVisible: () => island.isVisible(),
      onVisibilityChange: (open) => {
        clientOpen = open;
        sysShell.syncDock();
      },
      log: (line) => console.log(line),
    },
    startHidden ? "closed" : "open",
  );
  // 屏幕变了（接显示器、改分辨率、菜单栏自动隐藏）：岛重新摆
  screen.on("display-metrics-changed", () => island.sync());
  screen.on("display-added", () => island.sync());
  screen.on("display-removed", () => island.sync());
  syncIsland = () => {
    island.sync();
    sysShell.syncDock();
  };
  syncBackgrounds = () => {
    const color = windowBackground(settings.get());
    for (const win of [client, library?.get(), ...(pinned?.all() ?? [])]) {
      if (win && !win.isDestroyed()) win.setBackgroundColor(color);
    }
  };
  // 从组件库拖组件：影子画在整屏、永远穿透的影子层上（排在岛上面一级，拖到岛上时影子盖在岛上）
  const dragLayer = createOverlayWindow("drag", 4);
  dragWin = dragLayer.win;
  drag = new DragService(events, {
    layer: dragLayer.ops,
    islandPanel: () => {
      if (!island.isVisible() || !islandWin || islandWin.isDestroyed())
        return undefined;
      const win = islandWin.getBounds();
      const { panel } = island.getLayout();
      return { ...panel, x: win.x + panel.x, y: win.y + panel.y };
    },
    clientBounds: () =>
      client && !client.isDestroyed() && client.isVisible()
        ? client.getBounds()
        : undefined,
  });
  // 外来插件（adr-009、adr-014）：自查不起插件；三层存储各自隔离在 plugins/state 与 cache/plugins
  pluginState = new PluginState(
    {
      stateDir: home?.pluginsStateDir,
      cacheDir: home?.pluginsCacheDir,
    },
    events,
  );
  const storage = new StorageService({
    home,
    displayHomeDir: mode.homeDir ?? path.join(os.homedir(), ".deskmate"),
    pluginState,
    events,
    openDir: (dir) => shell.openPath(dir),
  });
  hosts = pluginHosts((line) => console.error(line));
  cards = desktopCardWindows();
  const desktop = new DesktopCards(events, cards);
  workspace = wireWorkspace({
    configDir: home?.configDir,
    events,
    projects: () => chat?.projects,
    desktop,
    pet: () => pet,
  });
  plugins = new PluginService({
    root:
      home?.pluginsInstalledDir ??
      path.join(os.tmpdir(), "deskmate-shots-plugins"),
    records: pluginsFile,
    git: systemGit,
    hosts,
    events,
    state: pluginState,
    lifecycle: workspace.lifecycle,
    log: (line) => console.error(line),
  });
  // 系统权限：主人从系统设置回到 Deskmate（任一窗口拿到焦点）时再查一次，改了开关马上知道
  const permissions = new PermissionService(events, macPermissions);
  app.on("browser-window-focus", () => permissions.refresh());
  // 正在播放与 Discord「正在收听」（adr-011、adr-012）
  ({ media, discord } = startNowPlaying({
    selfCheck: Boolean(shotsDir),
    allowDiscord: mode.allowDiscord,
    events,
    discordFile,
  }));
  // 灵动岛宠物联动（adr-013）：按插件开关闸门 + 多插件优先级仲裁
  pet = new PetService({
    file: petLinkagesFile,
    events,
    petEnabled: () => settings.get().island.pet,
    manifestOf: (id) => plugins?.manifestOf(id),
    activeManifestOf: (id) => plugins?.active(id)?.manifest,
    onAction: (pluginId, manifest, action) => {
      if (action.type === "openDesktop") {
        desktop.show(pluginId, action.target, manifest, true);
      } else {
        showClient();
        events.publish("ui.openPluginPanel", {
          plugin: pluginId,
          menu: action.target,
        });
      }
    },
  });
  systemMonitor = new SystemMonitorService(
    new MacSystemCollector(home?.binDir),
  );
  // 环境 → MCP 网关 → 对话（adr-018、016、017）
  const stack = createAgentStack({
    home,
    events,
    packaged: build.packaged,
    plugins: () => plugins,
    here: import.meta.dirname,
    version: app.getVersion(),
    // 自查的代码（几千行）只在自查时加载：正式启动不解析它
    fakeLaunch:
      shotsDir && !process.env.DESKMATE_CHAT_REAL
        ? (await import("./selfcheck/chat-agent.ts")).fakeChatLaunch
        : undefined,
  });
  ({ environment, mcp, chat } = stack);
  workspace.mount({
    service: plugins,
    state: pluginState,
    media,
    desktop,
    pet,
    systemMonitor,
    tools: mcp.service.hub,
  });
  guardPluginPermissions();
  const router = mountAll({
    workspace: workspace.service,
    app: new AppService(() => ({
      owner: os.userInfo().username,
      version: app.getVersion(),
    })),
    settings,
    dock: new DockService(dockFile),
    diag: new DiagService((line) => console.log(line)),
    ui,
    pins,
    placements,
    island,
    pet,
    motion,
    drag,
    permissions,
    update: updater,
    media,
    discord,
    plugins,
    pluginState,
    desktop,
    storage,
    systemMonitor,
    mcp: mcp.service,
    mcpEndpoints: mcp.endpoints,
    environment,
    codex: stack.codex,
    chat,
  });

  // 本机 HTTP 服务：只听 127.0.0.1、随机端口、每次启动一个新令牌
  const token = newToken();
  const server = createApiServer({
    token,
    router,
    events,
    log: (line) => console.error(line),
    // /mcp/ 下是 MCP 网关（adr-016），认自己发的挂载令牌
    mcp: mcp.handle,
  });
  const port = await listenPlan(server, mode.portPlan);
  mcp.setPort(port);
  stopServer = () => server.close();
  const endpoint: Endpoint = { base: `http://127.0.0.1:${port}`, token };
  if (home)
    runtimeFile = writeRuntime(home.root, {
      port,
      token,
      pid: process.pid,
      version: app.getVersion(),
      mode: mode.kind === "dev" ? "dev" : "packaged",
      homeDir: home.root,
    });
  if (mode.kind === "dev") {
    console.log(
      `DESKMATE_DEV_READY port=${port} home=${home?.root ?? "none"} island=${mode.allowIsland}`,
    );
  }
  const channel: Channel = "app:endpoint";
  ipcMain.handle(channel, () => endpoint);

  // 应用菜单与系统菜单栏图标：语言、隐藏菜单栏图标或灵动岛开关变了实时同步
  sysShell.syncMenu();
  events.subscribe((event) => {
    if (event.type === "settings.changed") sysShell.syncMenu();
  });

  // 先定明暗再开窗口：窗口底色要按它取
  applyColorMode(settings.get());
  // 系统外观变了（跟随系统时）：窗口底色跟着换
  nativeTheme.on("updated", syncBackgrounds);
  client = createClientWindow(settings.get(), mode.windowTitle);
  // 关掉客户端是收回灵动岛：窗口藏起来，app 还开着；退出走 ⌘Q（before-quit）
  client.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    void motion?.close();
  });
  client.on("closed", () => {
    client = undefined;
  });
  // 点程序坞里的图标：叫出客户端
  app.on("activate", showClient);

  if (home) plugins.startAll();

  // 打开后先查一次更新（没配置发布地址时什么都不做），之后每天一次
  updater.startDaily();
  if (process.argv.includes("--apply-update")) {
    const u = updater;
    void u.check().then(() => {
      const state = u.apply();
      console.log(
        `UPDATE ${state.progress.phase} ${state.progress.error?.key ?? ""}`,
      );
    });
  }

  if (shotsDir) {
    const { runShots } = await import("./selfcheck/shots.ts");
    await runShots(
      client,
      {
        settings,
        ui,
        pins,
        pinned,
        islandWin,
        motion,
        placements,
        islandLayout: () => island.getLayout(),
        permissions,
        plugins,
        streams: () => events.streams("ws") + events.streams("sse"),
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
