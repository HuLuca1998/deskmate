import os from "node:os";
import path from "node:path";
import { createAgentStackWith } from "../agent-stack-core.ts";
import type { Endpoint } from "../contract/checks.ts";
import { EventHub } from "../http/events-hub.ts";
import { mountAll, type Services } from "../http/mount.ts";
import { removeRuntime, writeRuntime } from "../http/runtime-file.ts";
import { createApiServer, listenPlan, newToken } from "../http/server.ts";
import { createMcpWith } from "../mcp/create.ts";
import { startNowPlaying } from "../media/start.ts";
import { AppService } from "../modules/app/service.ts";
import { DiagService } from "../modules/diag/service.ts";
import { DockService } from "../modules/dock/service.ts";
import { PLAIN_VAULT } from "../modules/mcp/secrets.ts";
import { OpenService } from "../modules/open/service.ts";
import { PermissionService } from "../modules/permissions/service.ts";
import { PlacementService } from "../modules/placements/service.ts";
import { DesktopCards } from "../modules/plugins/desktop.ts";
import { settleWithin } from "../modules/plugins/restart.ts";
import { PluginService } from "../modules/plugins/service.ts";
import { PluginState } from "../modules/plugins/state.ts";
import { ResourceService } from "../modules/resources/service.ts";
import { chatFacts, treeBelow } from "../modules/sessions/facts-view.ts";
import { SettingsService } from "../modules/settings/service.ts";
import { StorageService } from "../modules/storage/service.ts";
import { UiService } from "../modules/ui/service.ts";
import { Updater } from "../modules/update/updater.ts";
import { systemGit } from "../plugins/git.ts";
import { NodePluginHosts } from "../plugins/node-host.ts";
import { pluginStatic } from "../plugins/static.ts";
import { lastRunStore } from "../plugins/triggers.ts";
import {
  createDeskmateHome,
  type DeskmateHome,
  ensureHomeDirs,
} from "../store/home.ts";
import { JsonFile } from "../store/json-file.ts";
import { reapOrphans } from "../supervisor/reap.ts";
import { Supervisor } from "../supervisor/supervisor.ts";
import { inertDesktop } from "./desktop.ts";
import type { CoreHost } from "./host.ts";

/**
 * 唯一的一份装配（adr-030 §3）：起全部服务和本机接口。Electron 外壳（index.ts）、纯 Node 服务（serve.ts）、
 * 接口测试、无头自查都调它，差别只在 CoreHost 交进来的几样。这里不 import electron。
 */
export interface Core {
  services: Services;
  events: EventHub;
  home: DeskmateHome | undefined;
  endpoint: Endpoint;
  port: number;
  /** 子进程看护器：agent、MCP 下游、插件后台都经它起 */
  supervisor: Supervisor;
  /** 起插件、查更新：listen 之后外壳把窗口开好了再调 */
  start(): void;
  /** 收掉全部服务和子进程（幂等），最后调 host.exit */
  shutdown(code?: number): Promise<void>;
}

export async function createCore(host: CoreHost): Promise<Core> {
  const home = host.homeDir ? createDeskmateHome(host.homeDir) : undefined;
  // 三个入口（外壳、纯 Node、开发态）都经过这里：标准目录建齐，根目录收紧到只给本人
  if (home) ensureHomeDirs(home);
  const configFile = (name: string) => new JsonFile(home?.configDir, name);
  const test = host.mode === "test";
  // 测试态：子进程（插件、装依赖的命令）都看得到，不做动主人系统的事；Codex 设置页改的是临时目录里的样例
  if (test) process.env.DESKMATE_MODE = "test";
  const events = new EventHub();
  // 每个插件自己的目录：后台的 ctx.dataDir / cacheDir，插件的 MCP 命令从环境里拿到同一处（测试态、开发态各用各的）
  const pluginsRoot =
    home?.pluginsStateDir ?? path.join(os.tmpdir(), "deskmate-plugin-state");
  const pluginsCache =
    home?.pluginsCacheDir ?? path.join(os.tmpdir(), "deskmate-plugin-cache");
  const pluginDirs = (id: string) => ({
    dataDir: path.join(pluginsRoot, id, "files"),
    cacheDir: path.join(pluginsCache, id, "files"),
  });
  const pluginEnv = (id: string): Record<string, string> => ({
    DESKMATE_PLUGIN_DATA_DIR: pluginDirs(id).dataDir,
    DESKMATE_PLUGIN_CACHE_DIR: pluginDirs(id).cacheDir,
    DESKMATE_MODE: test ? "test" : host.dev ? "dev" : "normal",
  });
  // 子进程看护器（adr-030 §9）：agent、MCP 下游、插件后台各自一个进程组；
  // 上次没收干净的（崩溃、被强杀）按登记的 pid 和启动时间清掉，不按名字杀
  const childrenFile = home
    ? path.join(home.root, "run", "children.json")
    : undefined;
  if (childrenFile) await reapOrphans(childrenFile, host.log);
  const supervisor = new Supervisor({
    ...(childrenFile ? { runFile: childrenFile } : {}),
    log: host.log,
  });
  let shuttingDown: Promise<void> | undefined;
  const settings = new SettingsService(
    configFile("settings.json"),
    events,
    (next) => host.onSettings?.(next),
  );
  const ui = new UiService(events);
  const desktopParts = (host.desktop ?? inertDesktop())({
    settings,
    events,
    ui,
  });
  const updater = new Updater({
    currentVersion: host.version,
    build: host.build,
    cacheDir: home?.updatesCacheDir,
    bundle: host.updateBundle ?? null,
    arch: process.arch,
    onChange: (state) => events.publish("update.changed", state),
    quit: () => void shutdown(0),
  });
  // 外来插件（adr-009、adr-014）：三层存储各自隔离在 plugins/state 与 cache/plugins
  const pluginState = new PluginState(
    { stateDir: home?.pluginsStateDir, cacheDir: home?.pluginsCacheDir },
    events,
    host.vault ?? PLAIN_VAULT,
  );
  const storage = new StorageService({
    home,
    displayHomeDir: host.homeDir ?? path.join(os.homedir(), ".deskmate"),
    pluginState,
    events,
    ...(host.folders?.open ? { openDir: host.folders.open } : {}),
  });
  const desktop = new DesktopCards(
    events,
    host.cards ?? { open: () => {}, close: () => {}, focus: () => {} },
  );
  const plugins = new PluginService({
    root:
      home?.pluginsInstalledDir ?? path.join(os.tmpdir(), "deskmate-plugins"),
    records: new JsonFile(home?.pluginsDir, "registry.json"),
    git: host.git ?? systemGit,
    hosts: {
      start: (id, onGone) => pluginHost.start(id, onGone),
      stop: (id, opts) => pluginHost.stop(id, opts),
    },
    events,
    state: pluginState,
    lifecycle: {
      stopped: (id) => desktop.closePlugin(id),
      // 卸掉不留数据、或同一个 id 换了来源重装：MCP 那边的「直接用」和密钥、项目里的资源勾选一起清，
      // 不然别的来源的同名插件一装上就继承（mcp、resources 在下面才建，卸载只会发生在装配完之后）
      removed: (id) => {
        mcp.service.forgetPlugin(id);
        resources.forgetPlugin(id);
      },
    },
    log: host.log,
  });
  const permissions = new PermissionService(
    events,
    host.permissions ?? {
      status: () => "denied",
      ask: async () => {},
      openSettings: () => {},
    },
  );
  // 正在播放与 Discord「正在收听」（adr-011、adr-012）：测试不读主人在放的歌、不连 Discord
  const { media, discord } = startNowPlaying({
    selfCheck: test,
    allowDiscord: !test && Boolean(host.allowDiscord),
    events,
    discordFile: configFile("discord.json"),
    ...(host.mediaTool ? { tool: host.mediaTool } : {}),
  });
  // 环境 → MCP 网关 → 对话（adr-018、016、017）
  let port = 0;
  const cli = path.join(
    import.meta.dirname,
    "..",
    "cli",
    import.meta.filename.endsWith(".ts") ? "index.ts" : "index.js",
  );
  const stack = createAgentStackWith({
    home,
    events,
    vault: host.vault ?? PLAIN_VAULT,
    packaged: host.build.packaged,
    version: host.version,
    plugins: () => plugins,
    fakeLaunch: host.fakeLaunch,
    supervisor,
    ...(host.environment ? { environment: host.environment(events) } : {}),
    ...(host.idle ? { idle: true } : {}),
    host: {
      mcp: (log) =>
        createMcpWith({
          home,
          events,
          plugins: () => plugins,
          version: host.version,
          log,
          vault: host.vault ?? PLAIN_VAULT,
          supervisor,
          pluginEnv,
          // stdio 挂法：用跑 core 的同一个可执行文件当 Node 跑命令行的 mcp-bridge
          bridge: () => ({
            command: process.execPath,
            args: [cli, "mcp-bridge"],
            env: {
              ...(process.versions.electron
                ? { ELECTRON_RUN_AS_NODE: "1" }
                : {}),
              ...(home ? { DESKMATE_RUNTIME: home.runtimeFile } : {}),
            },
          }),
        }),
      folders: host.folders ?? {
        pickFolder: async () => undefined,
        reveal: () => {},
      },
      ...(host.openInTerminal ? { openInTerminal: host.openInTerminal } : {}),
    },
  });
  const { environment, mcp, chat, codex } = stack;
  const open = new OpenService(chat.projects, events);
  // 项目资源（adr-032 §4）：插件报清单，项目设置里勾；工具调用时按项目填进 origin
  const resources = new ResourceService({
    file: configFile("project-resources-v1.json"),
    events,
    plugins: () =>
      plugins.activeAll().map((p) => ({ id: p.id, name: p.manifest.name })),
    projects: () => chat.projects.list().map((p) => p.id),
  });
  mcp.service.hub.resourcesOf = (plugin, project) =>
    resources.allowed(plugin, project);
  // 插件的宿主（插件接口 3.0，adr-034）：插件是一组命令，有调用时才起进程，没人用就退
  const pluginHost = new NodePluginHosts({
    supervisor,
    events,
    service: plugins,
    state: pluginState,
    desktop,
    tools: () => mcp.service.hub,
    resources: () => resources,
    open,
    refOf: (session, p) => chat.sessions.refOf(session, p),
    chatFacts: (session, since) => chatFacts(chat.sessions, session, since),
    chatTree: (session) =>
      chat.sessions.raw(session) ? treeBelow(chat.sessions, session) : [],
    media: () => media,
    projects: () =>
      chat.projects
        .list()
        .map((p) => ({ id: p.id, name: p.name, path: p.path })),
    dirs: pluginDirs,
    env: pluginEnv,
    mode: test ? "test" : "normal",
    log: host.log,
    ...(host.pluginWarmMs !== undefined ? { warmMs: host.pluginWarmMs } : {}),
    lastRun: lastRunStore(new JsonFile(home?.pluginsDir, "triggers.json")),
  });
  chat.sessions.onDrop = (id) => pluginHost.chatDeleted(id);
  const services: Services = {
    app: new AppService(
      () => ({ owner: os.userInfo().username, version: host.version }),
      () => supervisor.list(),
    ),
    settings,
    dock: new DockService(
      configFile("dock.json"),
      configFile("workbench.json"),
    ),
    diag: new DiagService((line) => host.log(line)),
    ui,
    pins: desktopParts.pins,
    placements: new PlacementService(configFile("placements.json"), events),
    island: desktopParts.island,
    motion: desktopParts.motion,
    drag: desktopParts.drag,
    permissions,
    update: updater,
    media,
    discord,
    plugins,
    pluginState,
    pluginHost,
    desktop,
    storage,
    mcp: mcp.service,
    resources,
    mcpEndpoints: mcp.endpoints,
    environment,
    codex,
    chat,
  };

  // 本机 HTTP 服务：要令牌、查 Host；/mcp/ 下是 MCP 网关（adr-016），认自己发的挂载令牌
  const token = newToken();
  const server = createApiServer({
    token,
    router: mountAll(services),
    events,
    log: host.log,
    mcp: mcp.handle,
    plugins: pluginStatic(() => plugins),
    ...(host.webDir ? { web: { dir: host.webDir } } : {}),
    lan: host.listenHost !== undefined && host.listenHost !== "127.0.0.1",
  });
  port = await listenPlan(server, host.port, host.listenHost);
  mcp.setPort(port);
  const runtimeFile = home
    ? writeRuntime(home.root, {
        port,
        token,
        pid: process.pid,
        version: host.version,
        mode: host.dev ? "dev" : "packaged",
        homeDir: home.root,
      })
    : undefined;

  /**
   * 收尾：先把存盘落下去，等插件收尾（最多 3.5 秒），再落一遍，然后关子进程、服务、删 runtime.json，
   * 临走再落一遍（对话收尾之后才写的那些：等不到 200ms 的合批）。
   * 被强杀（关机、强制退出）也不丢 200ms 合批里的改动。
   */
  async function shutdown(code = 0): Promise<void> {
    shuttingDown ??= (async () => {
      // 每一步各自兜住：哪一步抛了（盘满、文件没权限）都接着收后面的，最后一定退得出去
      const step = async (name: string, run: () => unknown): Promise<void> => {
        try {
          await run();
        } catch (err) {
          host.log(`[shutdown] ${name} failed: ${String(err)}`);
        }
      };
      try {
        await step("flush", () => JsonFile.flushAll());
        await step("plugins", () =>
          settleWithin(async () => plugins.stopAll(), 3500),
        );
        await step("pluginHost", () =>
          settleWithin(() => pluginHost.stopAll(), 2500),
        );
        await step("flush", () => JsonFile.flushAll());
        await step("pluginState", () => pluginState.flush());
        await step("chat", () => chat.shutdown());
        await step("environment", () => environment.stop());
        await step("mcp", () => mcp.service.stopAll());
        // 剩下的子进程整组收掉：宽限 2 秒后强杀
        await step("supervisor", () =>
          settleWithin(() => supervisor.stopAll(2000), 3000),
        );
        await step("discord", () => discord.stop());
        await step("media", () => media.stop());
        await step("updater", () => updater.stop());
        await step("server", () => {
          server.closeAllConnections();
          server.close();
        });
        await step("runtime", () => removeRuntime(runtimeFile));
        await step("desktop", () => desktopParts.destroy());
        await step("flush", () => JsonFile.flushAll());
      } finally {
        host.exit(code);
      }
    })();
    return shuttingDown;
  }

  return {
    services,
    events,
    home,
    endpoint: { base: `http://127.0.0.1:${port}`, token },
    port,
    supervisor,
    start() {
      if (home) plugins.startAll();
      // 打开后先查一次更新（没配置发布地址时什么都不做），之后每天一次
      if (!test && !host.idle) updater.startDaily();
    },
    shutdown,
  };
}
