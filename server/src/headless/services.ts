import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createAgentStackWith } from "../agent-stack-core.ts";
import type { Launch } from "../chat/acp/process.ts";
import { memoryChat } from "../chat/memory.ts";
import type { EventHub } from "../http/events-hub.ts";
import type { Services } from "../http/mount.ts";
import { createMcpWith } from "../mcp/create.ts";
import { AppService } from "../modules/app/service.ts";
import { memoryCodex } from "../modules/codex/memory.ts";
import { DiagService } from "../modules/diag/service.ts";
import { DiscordService } from "../modules/discord/service.ts";
import { DockService } from "../modules/dock/service.ts";
import { DragService } from "../modules/drag/service.ts";
import { memoryEnvironment } from "../modules/environment/memory.ts";
import { IslandService } from "../modules/island/service.ts";
import { McpService } from "../modules/mcp/service.ts";
import { MediaService } from "../modules/media/service.ts";
import { PermissionService } from "../modules/permissions/service.ts";
import { PetService } from "../modules/pet/service.ts";
import { PinService } from "../modules/pins/service.ts";
import { PlacementService } from "../modules/placements/service.ts";
import { DesktopCards } from "../modules/plugins/desktop.ts";
import {
  PluginService,
  type PluginServiceDeps,
} from "../modules/plugins/service.ts";
import { PluginState } from "../modules/plugins/state.ts";
import { SettingsService } from "../modules/settings/service.ts";
import { ClientMotion } from "../modules/stage/service.ts";
import { StorageService } from "../modules/storage/service.ts";
import { SystemMonitorService } from "../modules/system-monitor/service.ts";
import { UiService } from "../modules/ui/service.ts";
import { Updater } from "../modules/update/updater.ts";
import { WorkspaceGrants } from "../modules/workspace/grants.ts";
import { WorkspaceHub } from "../modules/workspace/hub.ts";
import { PushRequests } from "../modules/workspace/pushes.ts";
import { GrantRequests } from "../modules/workspace/requests.ts";
import { WorkspaceService } from "../modules/workspace/service.ts";
import { systemGit } from "../plugins/git.ts";
import { createDeskmateHome } from "../store/home.ts";
import { JsonFile } from "../store/json-file.ts";
import { GitReader } from "../workspace/git.ts";
import { GitWriter } from "../workspace/git-write.ts";

/**
 * 不带 Electron 的整套服务（docs/adr-024-web版与三种终端.md §4）：service 都是真的，存盘只放内存或临时目录，
 * 窗口、系统权限、更新这些碰桌面的全是空实现。接口测试（http/http.test.ts）和无头自查入口（headless/index.ts）共用这一份装配。
 * 要看假窗口被怎么调的（测试），从 fakes 里换成自己的。
 */

type IslandDeps = ConstructorParameters<typeof IslandService>[1];
type PinDeps = ConstructorParameters<typeof PinService>[1];

export interface MemoryFakes {
  /** 页面量帧报上来的行 */
  frame?(line: string): void;
  island?: Partial<IslandDeps>;
  pins?: PinDeps;
  /** 对话的 agent 怎么起：不给就起不了（没装任何 agent） */
  launch?: Launch;
  /**
   * 环境、MCP 网关、对话（真的 codex、agy）、Codex 设置这一摞用和客户端同一份的装配（agent-stack-core.ts）；
   * 数据放这次的临时目录。port 是 HTTP 服务监听的端口（网关的地址要它，监听之后才知道）
   */
  real?: {
    port(): number;
    /** 不马上读主人的 shell 环境、不联网查新版本（测试只查接线时用） */
    idle?: boolean;
  };
  /** 装插件时怎么取仓库：不给就装不了 */
  git?: PluginServiceDeps["git"];
}

const ISLAND_SETTINGS = {
  enabled: true,
  size: "m" as const,
  cols: 6,
  rows: 2,
  expanded: false,
  opacity: 1,
  background: "clear" as const,
  pinnedRows: 0,
  pet: true,
  petSkin: "mochi" as const,
};

const tmp = (prefix: string) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

export function memoryServices(
  events: EventHub,
  fakes: MemoryFakes = {},
): Services {
  const home = createDeskmateHome(tmp("deskmate-memory-home-"));
  const pluginState = new PluginState(
    { stateDir: home.pluginsStateDir, cacheDir: home.pluginsCacheDir },
    events,
  );
  const media = new MediaService(events, undefined);
  const real = fakes.real;
  let plugins: PluginService | undefined;
  // 真 agent 模式：环境 → MCP 网关 → 对话 → Codex 设置这一摞和客户端是同一份（agent-stack-core.ts），
  // 只有客户端才给得出的几样换成纯 Node 的：密钥不进钥匙串、没有命令行桥、没有选文件夹框、不开终端
  const stack = real
    ? createAgentStackWith({
        home,
        events,
        packaged: false,
        version: "9.9.9",
        plugins: () => plugins,
        ...(real.idle ? { idle: true } : {}),
        host: {
          mcp: (log) => {
            const bundle = createMcpWith({
              home,
              events,
              plugins: () => plugins,
              version: "9.9.9",
              log,
              vault: MEMORY_VAULT,
              bridge: NO_BRIDGE,
            });
            return {
              ...bundle,
              endpoints: {
                ...bundle.endpoints,
                base: () => `http://127.0.0.1:${real.port()}/mcp/`,
              },
            };
          },
          folders: { pickFolder: async () => undefined, reveal: () => {} },
          openInTerminal: async () => {},
        },
      })
    : undefined;
  const mcp =
    stack?.mcp.service ??
    new McpService({
      file: new JsonFile(undefined, "mcp.json"),
      secretsFile: new JsonFile(undefined, "mcp-secrets.json"),
      vault: MEMORY_VAULT,
      events,
      activePlugins: () => [],
    });
  const mcpEndpoints = stack?.mcp.endpoints ?? {
    base: () => "http://127.0.0.1:0/mcp/",
    bridge: NO_BRIDGE,
  };
  const chat = stack?.chat ?? memoryChat(events, fakes.launch);
  // 工作区：授权、推送确认这些主人接口要它（插件自己调的那一半走 Electron 的协议，这里没有）
  const grants = new WorkspaceGrants(
    new JsonFile(undefined, "wg.json"),
    events,
  );
  const git = new GitReader({});
  const workspace = new WorkspaceService({
    grants,
    requests: new GrantRequests(grants, events, (id) => chat.projects.get(id)),
    hub: new WorkspaceHub({ git, root: (id) => chat.projects.get(id).path }),
    git,
    writer: new GitWriter({}),
    pushes: new PushRequests(events),
    projects: {
      list: () => chat.projects.list(),
      get: (id) => chat.projects.get(id),
    },
  });
  // 插件：真 agent 模式下从真的仓库装（系统的 git）；插件的后台要客户端进程才跑得了，这里起不来
  plugins = new PluginService({
    root: real ? home.pluginsInstalledDir : tmp("deskmate-memory-plugins-"),
    records: new JsonFile(real ? home.configDir : undefined, "pl.json"),
    git:
      fakes.git ??
      (real
        ? systemGit
        : {
            clone: () => Promise.reject(new Error("no git in memory services")),
          }),
    hosts: { start: () => {}, stop: () => {} },
    events,
    state: pluginState,
  });
  return {
    workspace,
    app: new AppService(() => ({ owner: "tester", version: "9.9.9" })),
    settings: new SettingsService(
      new JsonFile(tmp("deskmate-memory-settings-"), "s.json"),
      events,
      () => {},
    ),
    dock: new DockService(
      // 落在临时目录：版面要读得回来（刷新页面后页签、置顶还在不在，自查要看）
      new JsonFile(tmp("deskmate-memory-dock-"), "d.json"),
      new JsonFile(undefined, "w.json"),
    ),
    diag: new DiagService((line) => fakes.frame?.(line)),
    ui: new UiService(events),
    pins: new PinService(
      events,
      fakes.pins ?? { open: () => {}, close: () => {}, focus: () => {} },
    ),
    placements: new PlacementService(new JsonFile(undefined, "p.json"), events),
    island: new IslandService(events, {
      screen: () => ({
        bounds: { x: 0, y: 0, width: 1512, height: 982 },
        workArea: { x: 0, y: 38, width: 1512, height: 944 },
        internal: true,
      }),
      settings: () => ISLAND_SETTINGS,
      window: {
        setBounds: () => {},
        setInteractive: () => {},
        setVisible: () => {},
      },
      openClient: () => {},
      toggleClient: () => {},
      closeClient: () => {},
      ...fakes.island,
    }),
    pet: new PetService({
      file: new JsonFile(undefined, "pet.json"),
      events,
      petEnabled: () => true,
      manifestOf: () => undefined,
      activeManifestOf: () => undefined,
    }),
    drag: new DragService(events, {
      layer: { show: () => {}, hide: () => {} },
      islandPanel: () => undefined,
      clientBounds: () => undefined,
    }),
    permissions: new PermissionService(events, {
      status: () => "denied",
      ask: async () => {},
      openSettings: () => {},
    }),
    motion: new ClientMotion(
      events,
      {
        client: {
          isShown: () => false,
          isFocused: () => false,
          bounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
          show: () => {},
          hide: () => {},
          focus: () => {},
          capture: async () => null,
        },
        stage: {
          bounds: () => ({ x: 0, y: 0, width: 1512, height: 982 }),
          show: () => {},
          hide: () => {},
        },
        island: () => ({ x: 0, y: 0, width: 190, height: 38 }),
      },
      "closed",
    ),
    update: new Updater({
      currentVersion: "9.9.9",
      build: { repo: null, apiBase: "http://127.0.0.1:1", packaged: false },
      cacheDir: undefined,
      bundle: null,
      arch: "arm64",
      onChange: (state) => events.publish("update.changed", state),
      quit: () => {},
    }),
    media,
    discord: new DiscordService({
      file: new JsonFile(undefined, "discord.json"),
      events,
      media,
      ipc: undefined,
    }),
    plugins,
    pluginState,
    desktop: new DesktopCards(events, {
      open: () => {},
      close: () => {},
      focus: () => {},
    }),
    storage: new StorageService({
      home,
      displayHomeDir: home.root,
      pluginState,
      events,
    }),
    systemMonitor: new SystemMonitorService(),
    mcp,
    mcpEndpoints,
    environment: stack?.environment ?? memoryEnvironment(events),
    codex: stack?.codex ?? memoryCodex(events),
    chat,
  };
}

const MEMORY_VAULT = {
  seal: async (t: string) => t,
  open: async (t: string) => t,
};
const NO_BRIDGE = () => ({
  command: "deskmate",
  args: ["mcp-bridge"],
  env: {},
});
