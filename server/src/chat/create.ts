import fs from "node:fs";
import path from "node:path";
import type { AgentId } from "../contract/chat/views.ts";
import { readyChildEnv } from "../env/child-env.ts";
import type { EventHub } from "../http/events-hub.ts";
import { AgentSettingsService } from "../modules/agents/service.ts";
import { fingerprint, runCheck } from "../modules/goals/probe.ts";
import type { GoalService } from "../modules/goals/service.ts";
import { createGoals } from "../modules/goals/wire.ts";
import { JobService, wireJobHooks } from "../modules/jobs/service.ts";
import { JobStore } from "../modules/jobs/store.ts";
import { type MountEndpoints, mountServers } from "../modules/mcp/api.ts";
import type { Vault } from "../modules/mcp/secrets.ts";
import type { McpService } from "../modules/mcp/service.ts";
import { OwnerService } from "../modules/owner/service.ts";
import { ProjectService } from "../modules/projects/service.ts";
import { VarValues, varsPrompt } from "../modules/projects/vars.ts";
import { RoleService } from "../modules/roles/service.ts";
import { DispatchService } from "../modules/sessions/dispatch.ts";
import { SessionService } from "../modules/sessions/service.ts";
import type { SessionDeps } from "../modules/sessions/service-core.ts";
import { JsonFile } from "../store/json-file.ts";
import type { Supervisor } from "../supervisor/supervisor.ts";
import {
  isRepo,
  listBranches,
  openChatSpace,
  remoteDefault,
  renameChatBranch,
} from "../worktree/chat-worktree.ts";
import {
  inspectChatSpace,
  removeChatSpace,
  sizeKb,
} from "../worktree/chat-worktree-clean.ts";
import { helperSpaces } from "../worktree/helper-worktree.ts";
import { type Launch, processLauncher, type Resolve } from "./acp/process.ts";
import { readIcon } from "./agents/icon.ts";
import { AGENTS } from "./agents/index.ts";
import { catalogDir, probeCatalog } from "./catalog.ts";
import { SessionStore } from "./store.ts";

/**
 * 把对话这一摞装起来（adr-017、adr-026）：项目、会话、主人请求、agent 设置、角色、目标、派遣。
 * 不碰 Electron：选文件夹、在访达中显示由装配的一方给（host）。客户端和无头服务的真 agent 模式
 * 都经 agent-stack-core.ts 用这同一份，所以网页端和客户端的行为一样（product.md 第 117 条）。
 * 存盘放专属数据目录（项目清单在 config/，对话和主人请求在 data/），MCP 挂载借登记表（adr-016）。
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
  /** 外部管理者派的活单（adr-036） */
  jobs: JobService;
  owner: OwnerService;
  /** 每个 agent 的设置（adr-019） */
  agents: AgentSettingsService;
  shutdown(): void;
}

export function createChatWith(opts: {
  /** 只有桌面上才有的两样：选文件夹（没有就回 undefined）、在访达中显示 */
  host: {
    pickFolder(): Promise<string | undefined>;
    reveal(dir: string): void;
  };
  home: { configDir: string; dataDir: string; cacheDir: string } | undefined;
  events: EventHub;
  mcp: { service: McpService; endpoints: MountEndpoints };
  version: string;
  /** 命令找哪一份、用什么环境（环境服务，adr-018） */
  resolve: Resolve;
  /** 自查换成进程内的假 agent（testing/chat-agent.ts）：不起主人的 codex、agy，也就都当装了 */
  launch?: Launch;
  /** agent 进程经它起（独立进程组，退出时整组收掉，adr-030 §9） */
  supervisor?: Supervisor;
  /** 项目环境变量的值怎么加密（adr-031 §2）：客户端里是钥匙串；不给就不能填值 */
  vault?: Vault;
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
  let jobs: JobService | undefined;
  const projects = new ProjectService(
    new JsonFile(opts.home?.configDir, "projects-v1.json"),
    opts.events,
    {
      pickFolder: () => opts.host.pickFolder(),
      reveal: (dir) => opts.host.reveal(dir),
      onRemoved: (id) => sessions?.removeProject(id),
      git: { isRepo, remoteDefault, listBranches },
      ...(opts.vault
        ? {
            values: new VarValues(
              new JsonFile(opts.home?.configDir, "project-secrets-v1.json"),
              opts.vault,
            ),
          }
        : {}),
    },
  );
  const mcp = opts.mcp.service;
  const launch = opts.launch ?? processLauncher(opts.resolve, opts.supervisor);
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
    // 主人传上来的附件（adr-033 §2）：只放内存时不给，用临时目录
    ...(opts.home
      ? { attachmentsDir: path.join(opts.home.dataDir, "attachments") }
      : {}),
    installed,
    // 系统提示词：派遣的规矩 + 项目环境变量的名字和用途（adr-026、adr-031 §2）
    // 外部管理者派来的活单用它自己的规矩（adr-036 §4.6）
    bridge: (s) =>
      withVars(
        (s.manager ? jobs?.bridge(s) : undefined) ?? dispatch?.bridge(s),
        varsPrompt(projects.varsOf(s.projectId)),
      ),
    // 起 agent 进程时才解开变量的值放进环境；解不开的在对话里说一声
    // 主对话从基础分支单开工作区（adr-031 §4），和子 agent 的放在同一个根下
    ...(opts.home
      ? { chatSpaces: chatSpacesAt(path.join(opts.home.dataDir, "worktrees")) }
      : {}),
    projectEnv: async (s) => {
      const got = await projects.envOf(s.projectId);
      // 活单分到的编号（adr-036 §11）
      if (s.manager) Object.assign(got.env, jobs?.envOf(s.id));
      if (got.missing.length > 0)
        sessions?.note(s.id, {
          t: Date.now(),
          type: "notice",
          text: `Deskmate: project variable(s) ${got.missing.join(", ")} have no value on this computer and were not set.`,
        });
      return got.env;
    },
    agentSettings: {
      chosenFor: (agent) => agents.chosenFor(agent),
      catalogOf: (agent) => agents.catalogOf(agent),
      observe: (agent, config, version) =>
        agents.observe(agent, config, version),
      observeWindow: (agent, config, size) =>
        agents.observeWindow(agent, config, size),
      icon,
    },
    mounts: {
      ensure: (label, token) =>
        token && mcp.useMount(token)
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
    // 用主人 shell 的环境跑（和 agent 进程同一份，adr-018）：app 自己的环境里 PATH 只有系统那几个目录，
    // npm、pnpm、cargo 这些装在 homebrew / nvm 下的命令会找不到，检查就永远不过
    run: async (cwd, command) => runCheck(cwd, command, await readyChildEnv()),
    fingerprint,
    review: async (session, prompt) => dispatch?.review(session, prompt),
  });
  // 对话删了（连带下级、移除项目），它的目标一起清：不然一直留在 goals-v1.json 里
  sessions.onRemoved = (id) => goals.forget(id);
  dispatch = new DispatchService({
    sessions,
    roles,
    // 安静下来的主对话：外部管理者派的活单交给活单那一层收尾，别的交给目标（adr-036、adr-026 §3.14）
    idle: (id, stop) =>
      jobs?.isJob(id) ? jobs.turnEnd(id, stop) : void goals.idle(id, stop),
    spun: (id, why) => {
      if (jobs?.isJob(id)) jobs.spun(id, why);
    },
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
  jobs = createJobs({
    home: opts.home,
    events: opts.events,
    sessions,
    roles,
    projects,
    mcp: opts.mcp,
    launch,
    version: opts.version,
    ...(opts.supervisor ? { supervisor: opts.supervisor } : {}),
  });
  wireJobHooks(sessions, jobs);
  // 启动后补清一次（adr-031 §5）：已归档对话的工作区后来变干净了（比如 PR 合了）就清掉
  if (opts.home)
    setTimeout(() => void sessions?.sweepSpaces(), SWEEP_DELAY_MS).unref();
  return {
    projects,
    sessions,
    dispatch,
    roles,
    goals,
    jobs,
    owner,
    agents,
    shutdown() {
      // 先告诉活单和派遣「要退出了」，再关对话：关掉对话时那一轮的结束不再当成谁取消的来收
      jobs?.shutdown();
      dispatch?.shutdown();
      roles.flush();
      goals.flush();
      sessions?.shutdown();
      projects.flush();
      owner.flush();
      agents.flush();
    },
  };
}

const SWEEP_DELAY_MS = 30_000;

/** 派遣的系统提示词后面接上项目变量那一段；两样都没有就不带（不改原来「没有桥」的行为） */
function withVars(
  bridge: { systemPrompt: string; agentDir?: string } | undefined,
  vars: string,
): { systemPrompt: string; agentDir?: string } | undefined {
  if (!vars) return bridge;
  if (!bridge) return { systemPrompt: vars };
  return { ...bridge, systemPrompt: `${bridge.systemPrompt}\n\n${vars}` };
}

/** 主对话的工作区开在 root/<项目 id>/chat-<编号>，分支 deskmate/chat-<编号>；基础分支不给就跟远端默认 */
function chatSpacesAt(at: string): NonNullable<SessionDeps["chatSpaces"]> {
  // 用真实路径：/var → /private/var 这类软链会让 agent 算出一长串 ../（它们按真实路径算相对路径）
  fs.mkdirSync(at, { recursive: true });
  const root = fs.realpathSync(at);
  return {
    async open(repo, key, base) {
      if (!(await isRepo(repo))) return "not-repo";
      const from = base ?? (await remoteDefault(repo));
      // 原因拼进对话里那句说明（worktree/chat-worktree.ts 的 openChatSpace 同一个做法）
      if (!from)
        throw new Error(
          "no base branch could be determined (origin has no default branch and HEAD is detached); pick one in the project's settings",
        );
      const tail = key.split("/").pop() ?? key;
      return openChatSpace(
        repo,
        path.join(root, key),
        `deskmate/${tail}`,
        from,
      );
    },
    rename: renameChatBranch,
    inspect: inspectChatSpace,
    remove: removeChatSpace,
    size: sizeKb,
    defaultBase: remoteDefault,
    dirs(projectId) {
      const at = path.join(root, projectId);
      try {
        return fs
          .readdirSync(at, { withFileTypes: true })
          .filter((e) => e.isDirectory())
          .map((e) => path.join(at, e.name));
      } catch {
        return [];
      }
    },
  };
}

/** 外部管理者派活（adr-036）：存盘、挂载、探活、常驻服务都在这里接上 */
function createJobs(o: {
  home: { configDir: string; dataDir: string; cacheDir: string } | undefined;
  events: EventHub;
  sessions: SessionService;
  roles: RoleService;
  projects: ProjectService;
  mcp: { service: McpService; endpoints: MountEndpoints };
  launch: Launch;
  version: string;
  supervisor?: Supervisor;
}): JobService {
  const dir = o.home ? path.join(o.home.dataDir, "dispatch") : undefined;
  const store = new JobStore({
    jobs: new JsonFile(dir, "jobs-v1.json"),
    events: new JsonFile(dir, "job-events-v1.json", { compact: true }),
    settings: new JsonFile(o.home?.configDir, "job-settings-v1.json"),
  });
  return new JobService({
    store,
    sessions: o.sessions,
    roles: o.roles,
    events: o.events,
    projectPath: (id) => {
      try {
        return o.projects.get(id).path;
      } catch {
        return undefined;
      }
    },
    ...(o.home
      ? { worktrees: path.join(o.home.dataDir, "worktrees", "jobs") }
      : {}),
    agents: async () =>
      (await o.sessions.listAgents()).map((a) => ({
        id: a.id,
        installed: a.installed,
      })),
    probe: (agent) =>
      probeCatalog({
        launch: o.launch,
        spec: AGENTS[agent],
        cwd: catalogDir(),
        version: o.version,
        timeoutMs: 45_000,
      }),
    modeFor: (agent, tier) => AGENTS[agent].modeFor?.(tier),
    ...(o.supervisor
      ? {
          spawn: (spec) => {
            const child = o.supervisor?.spawn({
              key: `agent:service:${spec.key}`,
              kind: "agent",
              command: process.env.SHELL || "/bin/sh",
              args: ["-c", spec.command],
              env: Object.fromEntries(
                Object.entries({ ...process.env, ...spec.env }).filter(
                  (e): e is [string, string] => typeof e[1] === "string",
                ),
              ),
              cwd: spec.cwd,
            });
            if (!child) throw new Error("could not start the service");
            // 不读输出的话管道会写满，服务卡住
            child.proc.stdout?.resume();
            child.proc.stdin?.end();
            return {
              ...(child.proc.pid ? { pid: child.proc.pid } : {}),
              stop: () => void child.stop(),
              onExit: (cb) => child.onExit(cb),
            };
          },
        }
      : {}),
    mounts: {
      create: (label) =>
        o.mcp.service.createMount(label, false, "manager").token,
      remove: (token) => {
        o.mcp.service.deleteMount(token);
      },
      connect: (token, id) =>
        connectLines(mountServers(o.mcp.endpoints, token).stdio, id),
    },
  });
}

/** 贴进 Claude Code 的那一段（claude mcp add-json），和挂监视的命令（deskmate jobs tail） */
function connectLines(
  stdio: {
    command: string;
    args: readonly string[];
    env: { name: string; value: string }[];
  },
  id: string,
): { connect: string; watch: string } {
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  const env = Object.fromEntries(stdio.env.map((e) => [e.name, e.value]));
  const json = JSON.stringify({
    type: "stdio",
    command: stdio.command,
    args: stdio.args,
    env,
  });
  const cli = stdio.args[0] ?? "";
  const keep = stdio.env.filter((e) => e.name !== "DESKMATE_MCP_TOKEN");
  const prefix = keep.map((e) => `${e.name}=${q(e.value)}`).join(" ");
  return {
    connect: `claude mcp add-json deskmate ${q(json)}`,
    watch: `${prefix ? `${prefix} ` : ""}${q(stdio.command)} ${q(cli)} jobs tail --manager ${id}`,
  };
}
