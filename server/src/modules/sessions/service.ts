import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { hintAsks } from "../../chat/acp/normalize.ts";
import type { Launch } from "../../chat/acp/process.ts";
import { AGENTS } from "../../chat/agents/index.ts";
import { type Access, accessOf } from "../../chat/dispatch/access.ts";
import { gitInfo, hostName, instructionFiles } from "../../chat/environment.ts";
import { LiveSession, message } from "../../chat/live.ts";
import { Recorder } from "../../chat/recorder.ts";
import type { SessionStore, StoredSession } from "../../chat/store.ts";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import {
  type AskContent,
  type ChatEvent,
  keepTail,
  LIMITS,
  type ToolPatch,
} from "../../contract/chat/events.ts";
import {
  AGENT_IDS,
  type AgentId,
  type AgentInfo,
  type Environment,
  type SessionDetail,
  type SessionMeta,
  type SessionStatus,
} from "../../contract/chat/views.ts";
import type { EventHub } from "../../http/events-hub.ts";
import type { OwnerService, Settled } from "../owner/service.ts";
import type { ProjectService } from "../projects/service.ts";

/**
 * 对话（内核五样里的「会话」，adr-017）：建、删、列、发一轮、停、改配置、归档；每个开着的对话一个 LiveSession。
 * 内容经 Recorder 攒 100 毫秒写进 .jsonl 并推 sessions.event；单个对话的元数据变了推那一条 sessions.meta，清单增删推整张 sessions.changed（同一拍里的多次并成一次）。
 */

/**
 * 网关等主人答一张工具批准卡最多等多久：比 agent 自己的工具超时短（codex、agy 都在一分钟上下），
 * 到点先回一句「主人还没答」，不让 agent 那头超时成一条看不懂的错误
 */
const TOOL_ASK_MS = 45_000;

/** 每个对话的 MCP 挂载（adr-016）：令牌存在对话里，app 重启后挂载没了就重发一个 */
export interface Mounts {
  ensure(label: string, token: string | undefined): string;
  remove(token: string): void;
  /** ACP mcpServers 的写法：agent 支持 http 就给 http，否则 stdio 桥 */
  servers(token: string, http: boolean): unknown[];
  toolCount(token: string): Promise<number>;
}

export interface SessionDeps {
  store: SessionStore;
  projects: () => ProjectService;
  owner: OwnerService;
  events: EventHub;
  mounts: Mounts;
  launch: Launch;
  /** 主人的登录 shell 里找得到这个命令 */
  installed(command: string): Promise<boolean>;
  version: string;
  /** 进程闲多久就关（adr-017 §3） */
  idleMs: number;
  /** 轮外的话安静多久算说完（测试调短） */
  quietMs?: number;
  /** 每家 agent 的设置（adr-019）：新对话的默认值、对话里回的配置项并进模型表、图标 */
  agentSettings?: {
    chosenFor(agent: AgentId): Record<string, string>;
    observe(
      agent: AgentId,
      config: SessionMeta["config"],
      version?: string,
    ): void;
    icon(agent: AgentId): string | undefined;
  };
  /**
   * 派活走 Deskmate（adr-026）：每次给一个对话开进程时问一遍要追加的系统提示词和留给这家 agent 的目录。
   * 不给就是老样子（各家自带的子 agent 照常）
   */
  bridge?(
    session: StoredSession,
  ): { systemPrompt?: string; agentDir?: string } | undefined;
}

/** 派活那一层（adr-026）要听的几件事：会话服务不认识派活，装好后由它填进来 */
export interface SessionHooks {
  turnEnd(id: string, stop: string): void;
  route(
    id: string,
    ask: AskContent,
    signal: AbortSignal,
  ): Promise<Settled> | undefined;
  settle(id: string, state: "expired" | "cancelled"): void;
  nativeAgent(id: string): void;
  /** 来了一条工具事件：防空转那一层要看（adr-026 §3.15） */
  tool?(id: string, patch: ToolPatch): void;
  /** 这个对话要归档了，进程还没关：名下的下级先收尾（补评分、逐层归档，adr-026 §3.10） */
  archiving(id: string): Promise<void>;
  /** 归档完了，进程已经关了 */
  archived?(id: string): Promise<void>;
}

interface Entry {
  live: LiveSession;
  recorder: Recorder;
  status: SessionStatus;
  error?: string;
}

export class SessionService {
  private readonly d: SessionDeps;
  private readonly entries = new Map<string, Entry>();
  /** 派活那一层装好后填（和网关的 origin、askOwner 同一个做法） */
  hooks: SessionHooks | undefined;
  private changing = false;
  /** 这一拍里哪些对话变了；"all" 是清单本身变了 */
  private dirty: Set<string> | "all" = new Set();

  constructor(deps: SessionDeps) {
    this.d = deps;
    // app 重启前没答的提问：进程早没了，记成失效
    for (const req of deps.owner.takeOrphans())
      if (deps.store.get(req.sessionId))
        this.append(req.sessionId, [
          { t: Date.now(), type: "answer", id: req.id, state: "expired" },
        ]);
  }

  async listAgents(): Promise<AgentInfo[]> {
    return Promise.all(
      AGENT_IDS.map(async (id) => {
        const { name, command } = AGENTS[id];
        const info: AgentInfo = {
          id,
          name,
          command,
          installed: await this.d.installed(command),
        };
        const icon = this.d.agentSettings?.icon(id);
        if (icon) info.icon = icon;
        return info;
      }),
    );
  }

  /** MCP 挂载属于哪个对话：插件的工具被调时宿主告诉它是谁在调（adr-022 §4） */
  originOfMount(
    token: string,
  ): { session: string; project: string } | undefined {
    const s = this.d.store.list().find((x) => x.mount === token);
    return s ? { session: s.id, project: s.projectId } : undefined;
  }

  /**
   * MCP 网关要主人点头（工具没设成「直接用」）：在调用它的那个对话里开一张权限卡。
   * 挂载不属于哪个连着进程的对话（命令行挂的）回 undefined，网关照旧让主人去设置里放行。
   */
  async askTool(
    token: string,
    tool: {
      title: string;
      effect: "read" | "local" | "outward";
      args: unknown;
    },
    waitMs = TOOL_ASK_MS,
  ): Promise<"once" | "always" | "deny" | "timeout" | undefined> {
    const session = this.originOfMount(token)?.session;
    const live = session ? this.entries.get(session)?.live : undefined;
    if (!live) return undefined;
    const got = await live.askOwner(
      {
        kind: "permission",
        title: tool.title.slice(0, LIMITS.title),
        toolKind: tool.effect === "read" ? "read" : "other",
        input: keepTail(JSON.stringify(tool.args ?? {}), LIMITS.input),
        options: [
          { id: "once", name: "Allow once", kind: "allow_once" },
          { id: "always", name: "Always allow", kind: "allow_always" },
          { id: "deny", name: "Reject", kind: "reject_once" },
        ],
      },
      AbortSignal.timeout(waitMs),
    );
    if (got.state !== "answered")
      return got.state === "cancelled" ? "timeout" : "deny";
    return got.answer.kind === "permission" &&
      (got.answer.optionId === "once" || got.answer.optionId === "always")
      ? got.answer.optionId
      : "deny";
  }

  list(): SessionMeta[] {
    return this.d.store
      .list()
      .map((s) => this.view(s))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** 新建：先查装没装，再起进程（后台，拿到模型、模式这些配置项给界面选） */
  async create(
    projectId: string,
    agent: AgentId,
    child?: {
      parent: string;
      role?: string;
      step?: string;
      chosen?: Record<string, string>;
      cwd?: string;
      branch?: string;
    },
  ): Promise<SessionMeta> {
    this.d.projects().get(projectId);
    const { command } = AGENTS[agent];
    if (!(await this.d.installed(command)))
      throw new ApiError(ERRORS.chatAgentMissing, { command });
    const now = Date.now();
    const s: StoredSession = {
      id: randomUUID(),
      projectId,
      agent,
      title: "",
      createdAt: now,
      updatedAt: now,
      // 新对话的默认值（adr-019 §2）：会话建好后照「主人选过的」一项项设上
      // 子对话：角色里配的（模型、思考深度……）盖在这家的默认值上
      chosen: {
        ...this.d.agentSettings?.chosenFor(agent),
        ...child?.chosen,
      },
      config: [],
      mark: randomUUID().slice(0, 8),
      ...(child
        ? {
            parent: child.parent,
            ...(child.role ? { role: child.role } : {}),
            ...(child.step ? { step: child.step } : {}),
            ...(child.cwd ? { cwd: child.cwd, branch: child.branch } : {}),
            job: "working" as const,
          }
        : {}),
    };
    this.d.store.put(s);
    this.entry(s.id)
      .live.ensure()
      .catch((err) => this.failed(s.id, err));
    // 新建：清单多了一条，推整张
    this.changed();
    return this.view(s);
  }

  get(id: string): SessionDetail {
    const s = this.stored(id);
    const e = this.entries.get(id);
    e?.recorder.flush();
    // 记录里有一轮没收尾、进程却没在跑（app 重启、进程被关时正好在跑）：补记停下，界面不再一直「工作中」
    const inTurn =
      e !== undefined &&
      (e.live.busy || e.status === "running" || e.status === "waiting");
    if (!inTurn && openTurn(this.d.store.read(id)))
      this.append(id, [{ t: Date.now(), type: "turnEnd", stop: "cancelled" }]);
    const events = hintAsks(this.d.store.read(id), AGENTS[s.agent]);
    return { meta: this.view(s), events };
  }

  async environment(id: string): Promise<Environment> {
    const s = this.stored(id);
    const project = this.d.projects().get(s.projectId);
    const hello = this.entries.get(id)?.live.hello;
    const [git, mcpTools] = await Promise.all([
      gitInfo(project.path),
      s.mount ? this.d.mounts.toolCount(s.mount).catch(() => 0) : 0,
    ]);
    const agent: Environment["agent"] = {
      id: s.agent,
      name: hello?.name ?? AGENTS[s.agent].name,
    };
    if (hello?.version) agent.version = hello.version;
    const env: Environment = {
      host: hostName(),
      project: { name: project.name, path: project.path },
      instructions: instructionFiles(project.path),
      agent,
      config: s.config,
      mcpTools,
    };
    if (git) env.git = git;
    if (s.usage) env.usage = s.usage;
    return env;
  }

  /** 存盘里的那一份（派活那一层用）；没有回 undefined */
  raw(id: string): StoredSession | undefined {
    return this.d.store.get(id);
  }

  /** 全部对话存盘里的样子 */
  all(): StoredSession[] {
    return this.d.store.list();
  }

  /** 改派活那几样（这一路活的结果） */
  mark(id: string, patch: Pick<StoredSession, "job">): void {
    this.d.store.put({ ...this.stored(id), ...patch });
    this.changed(id);
  }

  /** 往一个对话的记录里记一条事件（派活那一层替 agent 记它报的计划） */
  note(id: string, event: ChatEvent): void {
    this.stored(id);
    this.entry(id).recorder.add(event, true);
  }

  /** 这个对话现在的权限档（adr-026 §3.5） */
  access(id: string): Access {
    const s = this.d.store.get(id);
    return s ? accessOf(s.config, AGENTS[s.agent].access) : "ask";
  }

  /** 在这个对话里开一张卡：主对话的给主人，子对话的照旧交给它的上级；进程没连着回 undefined */
  askIn(id: string, ask: AskContent, signal: AbortSignal) {
    return this.entries.get(id)?.live.askOwner(ask, signal);
  }

  /** 这个对话在哪个目录干活：有自己的工作区（还在）就是那里，否则是项目目录 */
  cwdOf(id: string): string {
    const s = this.stored(id);
    return s.cwd && fs.existsSync(s.cwd)
      ? s.cwd
      : this.d.projects().get(s.projectId).path;
  }

  busy(id: string): boolean {
    return this.entries.get(id)?.live.busy ?? false;
  }

  /** 一轮进行中插话：这家没有专门的方法回 failed，没有一轮在跑回 idle */
  async steer(id: string, text: string) {
    return (await this.entries.get(id)?.live.steer(text)) ?? "idle";
  }

  /**
   * 发一句话：立刻回，这一轮在后台跑，进展全靠推送（adr-017 §7）。
   * notice：这句不是主人说的，是 Deskmate 自动发的（下级的通知、上级派的任务，adr-026 §3.8）
   */
  send(id: string, text: string, notice?: { from?: string }): SessionMeta {
    const s = this.stored(id);
    const { live, recorder } = this.entry(id);
    if (live.busy) throw new ApiError(ERRORS.chatBusy);
    live.endAside();
    const now = Date.now();
    // 归档的对话再说话就回到活跃里
    const { archivedAt: _, ...rest } = s;
    this.d.store.put({
      ...rest,
      title: s.title || text.replace(/\s+/g, " ").trim().slice(0, 80),
      updatedAt: now,
    });
    recorder.add(
      notice
        ? notice.from === undefined
          ? { t: now, type: "notice", text }
          : { t: now, type: "notice", text, from: notice.from }
        : { t: now, type: "user", text },
    );
    recorder.add({ t: now, type: "turnStart" }, true);
    void live.prompt(text);
    this.changed(id);
    return this.view(this.stored(id));
  }

  async cancel(id: string): Promise<void> {
    this.stored(id);
    await this.entries.get(id)?.live.cancel();
  }

  /**
   * 改标题、某个配置项或归档；配置项记下主人的选择，进程重开时重设。
   * 归档：记下时间、关掉进程（没答的卡片失效），记录留着；取消归档只去掉时间，下一句再起进程
   */
  async update(
    id: string,
    patch: {
      title?: string;
      config?: { id: string; value: string };
      archived?: boolean;
    },
  ): Promise<SessionMeta> {
    if (patch.archived === true && this.stored(id).archivedAt === undefined)
      await this.hooks?.archiving(id);
    let s = this.stored(id);
    if (patch.title !== undefined) s = { ...s, title: patch.title };
    // 先查完参数再动进程：参数不对时什么都不变
    const archiving = patch.archived === true && s.archivedAt === undefined;
    if (archiving) s = { ...s, archivedAt: Date.now() };
    else if (patch.archived === false) {
      const { archivedAt: _, ...rest } = s;
      s = rest;
    }
    const c = patch.config;
    if (c) {
      if (
        !s.config
          .find((o) => o.id === c.id)
          ?.choices.some((x) => x.value === c.value)
      )
        throw new ApiError(ERRORS.invalid, { field: "config.value" });
      s = {
        ...s,
        chosen: { ...s.chosen, [c.id]: c.value },
        config: s.config.map((o) =>
          o.id === c.id ? { ...o, value: c.value } : o,
        ),
      };
    }
    this.d.store.put(s);
    if (archiving) {
      this.park(id);
      await this.hooks?.archived?.(id);
    }
    if (c)
      await this.entries
        .get(id)
        ?.live.setConfig(c.id, c.value)
        .catch((err) => {
          throw new ApiError(ERRORS.chatAgentFailed, { detail: message(err) });
        });
    this.changed(id);
    return this.view(this.stored(id));
  }

  delete(id: string): SessionMeta[] {
    this.drop(this.stored(id));
    this.changed();
    return this.list();
  }

  /** 项目移除了：它的对话一起删 */
  removeProject(projectId: string): void {
    const gone = this.d.store.list().filter((s) => s.projectId === projectId);
    for (const s of gone) this.drop(s);
    if (gone.length > 0) this.changed();
  }

  shutdown(): void {
    for (const e of this.entries.values()) {
      e.recorder.flush();
      e.live.close();
    }
    this.d.store.flush();
  }

  private drop(s: StoredSession): void {
    this.park(s.id);
    if (s.mount) this.d.mounts.remove(s.mount);
    this.d.store.remove(s.id);
  }

  /** 关掉进程、写完手里的记录；对话本身留着（归档、删除都先走这一步） */
  private park(id: string): void {
    const e = this.entries.get(id);
    e?.recorder.flush();
    e?.live.close();
    this.entries.delete(id);
  }

  private stored(id: string): StoredSession {
    const s = this.d.store.get(id);
    if (!s) throw new ApiError(ERRORS.chatSessionNotFound, { id });
    return s;
  }

  private view(s: StoredSession): SessionMeta {
    const e = this.entries.get(s.id);
    const { acpId: _a, chosen: _c, mount: _m, mark: _k, ...rest } = s;
    const meta: SessionMeta = { ...rest, status: e?.status ?? "idle" };
    if (e?.error) meta.error = e.error;
    return meta;
  }

  private append(id: string, events: ChatEvent[]): void {
    const from = this.d.store.append(id, events);
    this.d.events.publish("sessions.event", { sessionId: id, from, events });
  }

  private entry(id: string): Entry {
    const have = this.entries.get(id);
    if (have) return have;
    const recorder = new Recorder((events) => {
      if (this.d.store.get(id)) this.append(id, events);
    });
    const put = (patch: Partial<StoredSession>) =>
      this.d.store.put({ ...this.stored(id), ...patch });
    const entry: Entry = {
      recorder,
      status: "idle",
      live: new LiveSession({
        launch: this.d.launch,
        version: this.d.version,
        owner: this.d.owner,
        stored: () => this.stored(id),
        record: (e, now) => {
          recorder.add(e, now);
          if (e.type === "tool") this.hooks?.tool?.(id, e.tool);
        },
        meta: (patch) => {
          put(patch);
          if (patch.config)
            this.d.agentSettings?.observe(
              this.stored(id).agent,
              patch.config,
              entry.live.hello?.version,
            );
          this.changed(id);
        },
        status: (status) => {
          if (status === entry.status && !entry.error) return;
          entry.status = status;
          delete entry.error;
          this.changed(id);
        },
        mcpServers: (http) => {
          const token = this.d.mounts.ensure(
            `session ${id}`,
            this.stored(id).mount,
          );
          put({ mount: token });
          return this.d.mounts.servers(token, http);
        },
        cwd: () => this.cwdOf(id),
        idleMs: this.d.idleMs,
        ...(this.d.quietMs === undefined ? {} : { quietMs: this.d.quietMs }),
        ...(this.d.bridge
          ? { bridge: () => this.d.bridge?.(this.stored(id)) }
          : {}),
        turnEnd: (stop) => this.hooks?.turnEnd(id, stop),
        route: (ask, signal) => this.hooks?.route(id, ask, signal),
        settle: (state) => this.hooks?.settle(id, state),
        nativeAgent: () => this.hooks?.nativeAgent(id),
      }),
    };
    this.entries.set(id, entry);
    return entry;
  }

  private failed(id: string, err: unknown): void {
    const e = this.entries.get(id);
    if (!e) return;
    e.status = "error";
    e.error = "err.chat.agentFailed";
    e.recorder.add(
      {
        t: Date.now(),
        type: "error",
        key: "err.chat.agentFailed",
        detail: message(err),
      },
      true,
    );
    this.changed(id);
  }

  /** 推整张清单：同一拍里改了几次（用量、配置、状态一起来）只推一次 */
  /**
   * 元数据变了。给了 id 是「这一个对话变了」（状态、用量、标题、配置）：只推它那一条（sessions.meta）；
   * 不给是清单本身变了（新建、删除）：推整张（sessions.changed）。同一拍里的多次并成一次。
   * 一轮对话里状态要翻四五次、用量一直在变，每次推整张清单（连每个对话的全部配置选项）既大又挤占补发窗口。
   */
  private changed(id?: string): void {
    if (id === undefined) this.dirty = "all";
    else if (this.dirty !== "all") this.dirty.add(id);
    if (this.changing) return;
    this.changing = true;
    queueMicrotask(() => {
      this.changing = false;
      const dirty = this.dirty;
      this.dirty = new Set();
      if (dirty === "all")
        return void this.d.events.publish("sessions.changed", this.list());
      for (const one of dirty) {
        const stored = this.d.store.get(one);
        // 这一拍里又被删了：删除那头会推整张
        if (stored) this.d.events.publish("sessions.meta", this.view(stored));
      }
    });
  }
}

/** 最后一轮开了还没收尾（从后往前找，先碰到 turnStart） */
export function openTurn(events: readonly ChatEvent[]): boolean {
  for (let i = events.length - 1; i >= 0; i--) {
    const type = events[i]?.type;
    if (type === "turnEnd") return false;
    if (type === "turnStart") return true;
  }
  return false;
}
