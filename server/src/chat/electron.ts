import path from "node:path";
import { BrowserWindow, dialog, shell } from "electron";
import type { AgentId } from "../contract/chat/views.ts";
import { readyChildEnv } from "../env/child-env.ts";
import type { EventHub } from "../http/events-hub.ts";
import { AgentSettingsService } from "../modules/agents/service.ts";
import { fingerprint, runCheck } from "../modules/goals/probe.ts";
import type { GoalService } from "../modules/goals/service.ts";
import { createGoals } from "../modules/goals/wire.ts";
import { type MountEndpoints, mountServers } from "../modules/mcp/api.ts";
import type { McpService } from "../modules/mcp/service.ts";
import { OwnerService } from "../modules/owner/service.ts";
import { ProjectService } from "../modules/projects/service.ts";
import { RoleService } from "../modules/roles/service.ts";
import { DispatchService } from "../modules/sessions/dispatch.ts";
import { SessionService } from "../modules/sessions/service.ts";
import { JsonFile } from "../store/json-file.ts";
import { helperSpaces } from "../workspace/helper-worktree.ts";
import { type Launch, processLauncher, type Resolve } from "./acp/process.ts";
import { readIcon } from "./agents/icon.ts";
import { AGENTS } from "./agents/index.ts";
import { catalogDir, probeCatalog } from "./catalog.ts";
import { SessionStore } from "./store.ts";

/**
 * 把对话接进 app（adr-017）：Electron 的选文件夹框、在访达中显示从这里注入，
 * 存盘放专属数据目录（项目清单在 config/，对话和主人请求在 data/），MCP 挂载借登记表（adr-016）。
 * 三个 service 本身不碰 Electron，能在 node:test 里跑。
 */

/** 进程闲 10 分钟就关（adr-017 §3） */
const IDLE_MS = 10 * 60_000;

export interface Chat {
  projects: ProjectService;
  sessions: SessionService;
  /** 派子 agent（adr-026） */
  dispatch: DispatchService;
  /** 子代理的角色和调用记录（adr-026 §3.9） */
  roles: RoleService;
  /** 主对话的目标（adr-026 §3.14） */
  goals: GoalService;
  owner: OwnerService;
  /** 每个 agent 的设置（adr-019） */
  agents: AgentSettingsService;
  shutdown(): void;
}

export function createChat(opts: {
  home: { configDir: string; dataDir: string; cacheDir: string } | undefined;
  events: EventHub;
  mcp: { service: McpService; endpoints: MountEndpoints };
  version: string;
  /** 命令找哪一份、用什么环境（环境服务，adr-018） */
  resolve: Resolve;
  /** 自查换成进程内的假 agent（selfcheck/chat-agent.ts）：不起主人的 codex、agy，也就都当装了 */
  launch?: Launch;
}): Chat {
  const data = opts.home ? path.join(opts.home.dataDir, "sessions") : undefined;
  const ownerDir = opts.home
    ? path.join(opts.home.dataDir, "owner")
    : undefined;
  const owner = new OwnerService(
    new JsonFile(ownerDir, "requests-v1.json"),
    opts.events,
  );
  let sessions: SessionService | undefined;
  let dispatch: DispatchService | undefined;
  const projects = new ProjectService(
    new JsonFile(opts.home?.configDir, "projects-v1.json"),
    opts.events,
    {
      async pickFolder() {
        const parent = BrowserWindow.getFocusedWindow();
        const options: Electron.OpenDialogOptions = {
          properties: ["openDirectory", "createDirectory"],
        };
        const r = parent
          ? await dialog.showOpenDialog(parent, options)
          : await dialog.showOpenDialog(options);
        return r.canceled ? undefined : r.filePaths[0];
      },
      reveal: (dir) => shell.showItemInFolder(dir),
      onRemoved: (id) => sessions?.removeProject(id),
    },
  );
  const mcp = opts.mcp.service;
  const launch = opts.launch ?? processLauncher(opts.resolve);
  const installed = async (command: string) => {
    if (opts.launch) return true;
    // 启动时环境还在读：等读完再答，不然刚打开就列 agent 会全是「没装」
    await readyChildEnv();
    return opts.resolve(command) !== undefined;
  };
  // 图标从主人装的 app 里读一次就留着（adr-019 §3）
  const icons = new Map<AgentId, string | undefined>();
  const icon = (id: AgentId) => {
    if (!icons.has(id)) {
      const where = AGENTS[id].icon;
      icons.set(id, where ? readIcon(where) : undefined);
    }
    return icons.get(id);
  };
  const agents = new AgentSettingsService({
    catalogs: new JsonFile(opts.home?.cacheDir, "agent-catalogs-v1.json"),
    defaults: new JsonFile(opts.home?.configDir, "agent-defaults-v1.json"),
    events: opts.events,
    name: (id) => AGENTS[id].name,
    installed: (id) => installed(AGENTS[id].command),
    icon,
    probe: (id) =>
      probeCatalog({
        launch,
        spec: AGENTS[id],
        cwd: catalogDir(),
        version: opts.version,
      }),
  });
  sessions = new SessionService({
    store: new SessionStore(data),
    projects: () => projects,
    owner,
    events: opts.events,
    launch,
    version: opts.version,
    idleMs: IDLE_MS,
    installed,
    bridge: (s) => dispatch?.bridge(s),
    agentSettings: {
      chosenFor: (agent) => agents.chosenFor(agent),
      observe: (agent, config, version) =>
        agents.observe(agent, config, version),
      icon,
    },
    mounts: {
      ensure: (label, token) =>
        token && mcp.mountOf(token)
          ? token
          : mcp.createMount(label, false).token,
      remove: (token) => {
        mcp.deleteMount(token);
      },
      servers: (token, http) => {
        const m = mountServers(opts.mcp.endpoints, token);
        return [http ? m.http : m.stdio];
      },
      async toolCount(token) {
        const mount = mcp.mountOf(token);
        return mount ? mcp.countFor(mount) : 0;
      },
    },
  });
  const roles = new RoleService(
    new JsonFile(opts.home?.configDir, "agent-roles-v1.json"),
    new JsonFile(
      opts.home ? path.join(opts.home.dataDir, "dispatch") : undefined,
      "calls-v1.json",
    ),
    opts.events,
  );
  const all = sessions;
  const goals = createGoals({
    file: new JsonFile(
      opts.home ? path.join(opts.home.dataDir, "dispatch") : undefined,
      "goals-v1.json",
    ),
    events: opts.events,
    sessions: () => all,
    projects: () => projects,
    run: (cwd, command) => runCheck(cwd, command),
    fingerprint,
    review: async (session, prompt) => dispatch?.review(session, prompt),
  });
  dispatch = new DispatchService({
    sessions,
    roles,
    idle: (id, stop) => void goals.idle(id, stop),
    file: new JsonFile(
      opts.home ? path.join(opts.home.dataDir, "dispatch") : undefined,
      "outbox-v1.json",
    ),
    // 下级的独立工作区放在数据目录下面，不进项目：只放内存时不给
    ...(opts.home
      ? {
          spaces: helperSpaces(path.join(opts.home.dataDir, "worktrees")),
        }
      : {}),
    // 留给各家 agent 写文件的目录（拦自带子 agent 的钩子）：只放内存时不给
    agentDir: (agent) =>
      opts.home ? path.join(opts.home.dataDir, "agents", agent) : undefined,
  });
  return {
    projects,
    sessions,
    dispatch,
    roles,
    goals,
    owner,
    agents,
    shutdown() {
      roles.flush();
      goals.flush();
      sessions?.shutdown();
      projects.flush();
      owner.flush();
      agents.flush();
    },
  };
}
