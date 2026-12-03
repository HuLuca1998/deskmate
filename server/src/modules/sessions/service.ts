import { randomUUID } from "node:crypto";
import { AGENTS, type Launch } from "../../chat/agent.ts";
import { gitInfo, hostName, instructionFiles } from "../../chat/environment.ts";
import { LiveSession } from "../../chat/live.ts";
import { Recorder } from "../../chat/recorder.ts";
import type { SessionStore, StoredSession } from "../../chat/store.ts";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import type { ChatEvent } from "../../contract/chat/events.ts";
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
import type { OwnerService } from "../owner/service.ts";
import type { ProjectService } from "../projects/service.ts";

/**
 * 对话（内核五样里的「会话」，adr-017）：建、删、列、发一轮、停、改配置；每个开着的对话一个 LiveSession。
 * 内容经 Recorder 攒 100 毫秒写进 .jsonl 并推 sessions.event；元数据变了推整张 sessions.changed。
 */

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

  constructor(deps: SessionDeps) {
    this.d = deps;
    // app 重启前没答的提问：进程早没了，记成失效
    for (const req of deps.owner.takeOrphans()) {
      if (!deps.store.get(req.sessionId)) continue;
      this.append(req.sessionId, [
        { t: Date.now(), type: "answer", id: req.id, state: "expired" },
      ]);
    }
  }

  async listAgents(): Promise<AgentInfo[]> {
    return Promise.all(
      AGENT_IDS.map(async (id) => ({
        id,
        name: AGENTS[id].name,
        command: AGENTS[id].command,
        installed: await this.d.installed(AGENTS[id].command),
      })),
    );
  }

  list(): SessionMeta[] {
    return this.d.store
      .list()
      .map((s) => this.view(s))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** 新建：先查装没装，再起进程（后台，拿到模型、模式这些配置项给界面选） */
  async create(projectId: string, agent: AgentId): Promise<SessionMeta> {
    this.d.projects().get(projectId);
    const spec = AGENTS[agent];
    if (!(await this.d.installed(spec.command)))
      throw new ApiError(ERRORS.chatAgentMissing, { command: spec.command });
    const now = Date.now();
    const s: StoredSession = {
      id: randomUUID(),
      projectId,
      agent,
      title: "",
      createdAt: now,
      updatedAt: now,
      chosen: {},
      config: [],
    };
    this.d.store.put(s);
    const entry = this.entry(s.id);
    entry.live.ensure().catch((err) => this.failed(s.id, err));
    this.changed();
    return this.view(s);
  }

  get(id: string): SessionDetail {
    const s = this.stored(id);
    const entry = this.entries.get(id);
    entry?.recorder.flush();
    return { meta: this.view(s), events: this.d.store.read(id) };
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

  /** 发一句话：立刻回，这一轮在后台跑，进展全靠推送（adr-017 §7） */
  send(id: string, text: string): SessionMeta {
    const s = this.stored(id);
    const entry = this.entry(id);
    if (entry.live.busy) throw new ApiError(ERRORS.chatBusy);
    const now = Date.now();
    const title = s.title || text.replace(/\s+/g, " ").trim().slice(0, 80);
    this.d.store.put({ ...s, title, updatedAt: now });
    entry.recorder.add({ t: now, type: "user", text });
    entry.recorder.add({ t: now, type: "turnStart" }, true);
    void entry.live.prompt(text);
    this.changed();
    return this.view(this.stored(id));
  }

  async cancel(id: string): Promise<void> {
    this.stored(id);
    await this.entries.get(id)?.live.cancel();
  }

  /** 改标题或某个配置项；配置项记下主人的选择，进程重开时重设 */
  async update(
    id: string,
    patch: { title?: string; config?: { id: string; value: string } },
  ): Promise<SessionMeta> {
    let s = this.stored(id);
    if (patch.title !== undefined) s = { ...s, title: patch.title };
    if (patch.config) {
      const { id: cid, value } = patch.config;
      const opt = s.config.find((c) => c.id === cid);
      if (!opt?.choices.some((c) => c.value === value))
        throw new ApiError(ERRORS.invalid, { field: "config.value" });
      s = {
        ...s,
        chosen: { ...s.chosen, [cid]: value },
        config: s.config.map((c) => (c.id === cid ? { ...c, value } : c)),
      };
    }
    this.d.store.put(s);
    if (patch.config) {
      try {
        await this.entries
          .get(id)
          ?.live.setConfig(patch.config.id, patch.config.value);
      } catch (err) {
        throw new ApiError(ERRORS.chatAgentFailed, { detail: message(err) });
      }
    }
    this.changed();
    return this.view(this.stored(id));
  }

  delete(id: string): SessionMeta[] {
    const s = this.stored(id);
    this.drop(s);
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
    const e = this.entries.get(s.id);
    if (e) {
      e.recorder.flush();
      e.live.close();
      this.entries.delete(s.id);
    }
    if (s.mount) this.d.mounts.remove(s.mount);
    this.d.store.remove(s.id);
  }

  private stored(id: string): StoredSession {
    const s = this.d.store.get(id);
    if (!s) throw new ApiError(ERRORS.chatSessionNotFound, { id });
    return s;
  }

  private view(s: StoredSession): SessionMeta {
    const e = this.entries.get(s.id);
    const meta: SessionMeta = {
      id: s.id,
      projectId: s.projectId,
      agent: s.agent,
      title: s.title,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      status: e?.status ?? "idle",
      config: s.config,
    };
    if (s.usage) meta.usage = s.usage;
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
    const entry: Entry = {
      recorder,
      status: "idle",
      live: new LiveSession({
        launch: this.d.launch,
        version: this.d.version,
        owner: this.d.owner,
        stored: () => this.stored(id),
        record: (e, now) => recorder.add(e, now),
        meta: (patch) => {
          const s = this.stored(id);
          this.d.store.put({ ...s, ...patch });
          this.changed();
        },
        status: (status, error) => {
          entry.status = status;
          if (error) entry.error = error;
          else delete entry.error;
          this.changed();
        },
        mcpServers: (http) => {
          const s = this.stored(id);
          const token = this.d.mounts.ensure(`session ${id}`, s.mount);
          if (token !== s.mount) this.d.store.put({ ...s, mount: token });
          return this.d.mounts.servers(token, http);
        },
        cwd: () => this.d.projects().get(this.stored(id).projectId).path,
        idleMs: this.d.idleMs,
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
    this.changed();
  }

  private changed(): void {
    this.d.events.publish("sessions.changed", this.list());
  }
}

const message = (err: unknown) =>
  err instanceof Error ? err.message : String(err);
