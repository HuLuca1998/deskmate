import fs from "node:fs";
import type { Launch } from "../../chat/acp/process.ts";
import {
  AttachmentStore,
  type PromptCaps,
  promptBlocks,
} from "../../chat/attachments.ts";
import { freshConfig } from "../../chat/catalog.ts";
import { LiveSession } from "../../chat/live.ts";
import { DirMissing, failure } from "../../chat/live-launch.ts";
import { ProjectFiles } from "../../chat/project-files.ts";
import { Recorder } from "../../chat/recorder.ts";
import type { SessionStore, StoredSession } from "../../chat/store.ts";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { type AgentCatalog, windowOf } from "../../contract/chat/agents.ts";
import type {
  Attachment,
  FileHit,
  FileRef,
} from "../../contract/chat/attachments.ts";
import { COMPACT_KEY, readCompactAt } from "../../contract/chat/compact.ts";
import type {
  AskContent,
  ChatEvent,
  ToolPatch,
} from "../../contract/chat/events.ts";
import type {
  AgentId,
  SessionMeta,
  SessionStatus,
  SpaceReport,
} from "../../contract/chat/views.ts";
import type { EventHub } from "../../http/events-hub.ts";
import type { OwnerService, Settled } from "../owner/service.ts";
import type { ProjectService } from "../projects/service.ts";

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
  /** 附件存在哪（adr-033 §2）：不给就用系统临时目录（自查、测试） */
  attachmentsDir?: string;
  /** 轮外的话安静多久算说完（测试调短） */
  quietMs?: number;
  /** 点了停止之后等 agent 多久，到点还在跑就关连接（测试调短） */
  stopGraceMs?: number;
  /** 轮外起进程最多等多久（测试调短） */
  startMs?: number;
  /** 每家 agent 的设置（adr-019）：新对话的默认值、对话里回的配置项并进模型表、图标 */
  agentSettings?: {
    chosenFor(agent: AgentId): Record<string, string>;
    /** 这家最新的模型表：没连着进程的对话拿它的选项给主人挑 */
    catalogOf?(agent: AgentId): AgentCatalog | undefined;
    observe(
      agent: AgentId,
      config: SessionMeta["config"],
      version?: string,
    ): void;
    /** 这家眼下用的模型窗口多大（token 数） */
    observeWindow?(
      agent: AgentId,
      config: SessionMeta["config"],
      size: number,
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
  /** 起 agent 进程时要多放进环境的：项目环境变量的值（adr-031 §2），这一刻才解开 */
  projectEnv?(session: StoredSession): Promise<Record<string, string>>;
  /** 主对话自己的工作区（adr-031 §4）；不给就都在项目目录里干（测试） */
  chatSpaces?: ChatSpaces;
}

/**
 * 主对话的工作区怎么开（现在是 git worktree，worktree/chat-worktree.ts）：会话这一层不认识 git。
 * open 不给 base 就用远端的默认分支；项目不是仓库回 "not-repo"；开不出来回 undefined，或者抛一个 Error——
 * 它的 message 是一行英文原因（git 的报错在里面），会原样拼进对话里那句说明
 */
export interface ChatSpaces {
  open(
    repo: string,
    key: string,
    base?: string,
  ): Promise<
    { dir: string; branch: string; base: string } | "not-repo" | undefined
  >;
  rename(dir: string, from: string, to: string): Promise<string | undefined>;
  /** 查一个工作区能不能清（adr-031 §5） */
  inspect(
    repo: string,
    dir: string,
    base: string,
    fetch?: boolean,
    recorded?: string,
  ): Promise<SpaceReport>;
  /** 删工作区和它的分支；force 是主人看过会丢什么之后点的 */
  remove(
    repo: string,
    dir: string,
    branch: string | undefined,
    force: boolean,
  ): Promise<boolean>;
  /** 这个项目的工作区根下面现在有哪些目录 */
  dirs(projectId: string): string[];
  /** 占了多少磁盘（KB） */
  size(dir: string): Promise<number | undefined>;
  /** 项目没选基础分支时跟的远端默认分支 */
  defaultBase(repo: string): Promise<string | undefined>;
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
  /** 主人点了停止（不是别的 agent、Deskmate 自己停的）/ 主人又说话了：派遣那一层据此决定叫不叫醒它 */
  ownerStopped?(id: string): void;
  ownerSpoke?(id: string): void;
  /** 主人要把这棵任务树整个停下：名下在干的下级都停掉，回停了哪几个（主对话自己这一轮由调用方停） */
  stopTree?(id: string): string[];
  /** 这个对话要归档了，进程还没关：名下的下级先收尾（补评分、逐层归档，adr-026 §3.10） */
  archiving(id: string): Promise<void>;
  /** 归档完了，进程已经关了 */
  archived?(id: string): Promise<void>;
  /**
   * 这个对话要删了（below 是它名下的全部下级，最深的在前），记录还在：下级停下、各处记着它们的东西清掉、
   * 干净的独立工作区收掉。回的 Promise 完了，上级自己的工作区才收（下级的工作区是从它那里开的）
   */
  removing?(id: string, below: readonly StoredSession[]): Promise<void>;
}

/** 记录到了这么多条就不再数有过几轮（hadTurns）：一轮都没有过的对话没有这么长 */
const TURN_SCAN = 200;

interface Entry {
  live: LiveSession;
  recorder: Recorder;
  status: SessionStatus;
  error?: string;
}

/**
 * 会话服务的底：存盘、每个开着的对话的进程和记录、元数据推送。对外的操作在 service.ts（SessionService 继承它）。
 * 拆成两个文件只是因为单文件到了 500 行上限，不是两层抽象。
 */
export class SessionCore {
  protected readonly d: SessionDeps;
  protected readonly entries = new Map<string, Entry>();
  /** 派活那一层装好后填（和网关的 origin、askOwner 同一个做法） */
  hooks: SessionHooks | undefined;
  /** 一个对话删掉之后（下级也各叫一次）：别处按对话记着的东西跟着清（目标） */
  onRemoved: ((id: string) => void) | undefined;
  protected changing = false;
  /** 这一拍里哪些对话变了；"all" 是清单本身变了 */
  protected dirty: Set<string> | "all" = new Set();

  /** 主人一句话带的附件（adr-033） */
  protected readonly attachments: AttachmentStore;
  /** @ 引用的文件列表 */
  protected readonly projectFiles = new ProjectFiles();

  constructor(deps: SessionDeps) {
    this.d = deps;
    this.attachments = new AttachmentStore(deps.attachmentsDir);
    // app 重启前没答的提问：进程早没了，记成失效
    for (const req of deps.owner.takeOrphans())
      if (deps.store.get(req.sessionId))
        this.append(req.sessionId, [
          { t: Date.now(), type: "answer", id: req.id, state: "expired" },
        ]);
    // app 重启前排着没发的话：那一轮早没了，不自己发，按住等主人回来看（product.md 第 157 条）
    for (const s of deps.store.list())
      if (s.queued?.length && !s.queueHeld)
        deps.store.put({ ...s, queueHeld: true });
  }

  /** 起进程前：工作区被清掉了就重开（SessionService 里接上，adr-031 §5） */
  protected spaceReady(_id: string): Promise<void> {
    return Promise.resolve();
  }

  /** 一轮结束了（记录已经记好）：先交给派遣、活单那一层收；SessionService 接着看主人排着的话 */
  protected turnEnded(id: string, stop: string): void {
    this.hooks?.turnEnd(id, stop);
  }

  /** 不是因为一轮结束而空下来的（进程起好了、轮外等着的卡答完了）；SessionService 里接上 */
  protected freed(_id: string): void {}

  /**
   * 整棵任务树停下（任务总览里的「全部停下」，product.md 第 159 条）：名下在干的下级交给派遣那一层停，
   * 回停了哪几个；没有派遣层、没派过下级就是空的。这个对话自己那一轮由调用方接着停
   */
  stopTree(id: string): string[] {
    this.stored(id);
    return this.hooks?.stopTree?.(id) ?? [];
  }

  /** 这个对话在哪个目录干活：有自己的工作区（还在）就是那里，否则是项目目录 */

  cwdOf(id: string): string {
    const s = this.stored(id);
    return s.cwd && fs.existsSync(s.cwd)
      ? s.cwd
      : this.d.projects().get(s.projectId).path;
  }

  /** 起 agent 进程用的目录：不在了就直说，不交给 spawn 去报那句让人以为命令没装的 ENOENT */
  private launchDir(id: string): string {
    const dir = this.cwdOf(id);
    // 项目的文件夹也查：对话有自己的工作区时那个目录还在，可它的 .git 指着项目的仓库，仓库没了里面的 git 全是坏的
    const home = this.d.projects().get(this.stored(id).projectId).path;
    for (const d of [home, dir]) if (!fs.existsSync(d)) throw new DirMissing(d);
    return dir;
  }

  list(): SessionMeta[] {
    return this.d.store
      .list()
      .map((s) => this.view(s))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  shutdown(): void {
    for (const e of this.entries.values()) {
      e.recorder.flush();
      e.live.close();
    }
    this.d.store.flush();
  }

  /** 删掉一个对话之后告诉谁（插件清按对话存的东西，adr-037 §7）；装配时填 */
  onDrop: ((id: string) => void) | undefined;

  protected drop(s: StoredSession): void {
    this.park(s.id);
    if (s.mount) this.d.mounts.remove(s.mount);
    this.d.store.remove(s.id);
    this.attachments.remove(s.id);
    this.onDrop?.(s.id);
  }

  /** 收一个传上来的附件（adr-033 §4） */
  upload(
    id: string,
    name: string,
    kind: "image" | "file" | "text",
    type: string | undefined,
    bytes: Buffer,
  ): Attachment {
    this.stored(id);
    return this.attachments.save(id, name, kind, type, bytes);
  }

  /** 取一个附件的磁盘位置；没有就报「附件找不到了」（40411；以前报的是 40400「没有这个接口」） */
  attachmentFile(id: string, stored: string): string {
    this.stored(id);
    const file = this.attachments.file(id, stored);
    if (!file) throw new ApiError(ERRORS.chatAttachmentNotFound);
    return file;
  }

  /** @ 引用：列这个对话工作目录里的文件和文件夹 */
  /**
   * 主人的话里的 @ 引用、带的附件（adr-033）：只认工作目录里真有的；Deskmate 自己发的通知不认。
   * attach 在起好进程、知道 agent 收什么之后再拼成内容块
   */
  protected extras(
    id: string,
    text: string,
    files: readonly Attachment[],
    notice: boolean,
  ) {
    const cwd = this.cwdOf(id);
    const refs = notice ? [] : this.projectFiles.resolve(cwd, text);
    const attach =
      files.length || refs.length
        ? (caps: PromptCaps) =>
            promptBlocks(
              files,
              refs,
              { store: this.attachments, session: id, cwd },
              caps,
            )
        : undefined;
    return { refs, attach };
  }

  /** 插件页面往对话里加的引用（adr-033 §8）：认得才回，路径相对对话的工作目录 */
  refOf(id: string, p: string): FileRef | undefined {
    const s = this.stored(id);
    return this.projectFiles.ref(
      this.cwdOf(id),
      p,
      this.d.projects().get(s.projectId).path,
    );
  }

  listFiles(id: string, q: string): Promise<FileHit[]> {
    return this.projectFiles.search(this.cwdOf(id), q);
  }

  /** 关掉进程、写完手里的记录；对话本身留着（归档、删除都先走这一步） */
  protected park(id: string): void {
    const e = this.entries.get(id);
    e?.recorder.flush();
    e?.live.close();
    this.entries.delete(id);
  }

  /**
   * app 重启后：这个对话的记录里还没着落的请求卡记成失效，回补了几张。
   * 主人自己的卡启动时有 takeOrphans 收；交给上级、交给外部管理者答的那种只记在答的那一头的内存里，
   * 进程没了就答不回去，记录里那张卡没有 answer，折叠出来永远是待答
   */
  expireAsks(id: string): number {
    if (!this.d.store.get(id)) return 0;
    const open = new Set<string>();
    for (const e of this.d.store.read(id))
      if (e.type === "ask") open.add(e.id);
      else if (e.type === "answer") open.delete(e.id);
    if (open.size > 0)
      this.append(
        id,
        [...open].map((ask) => ({
          t: Date.now(),
          type: "answer" as const,
          id: ask,
          state: "expired" as const,
        })),
      );
    return open.size;
  }

  /**
   * 关掉这个对话的 agent 进程，对话和它在 agent 那边的会话都留着：下一句话重新起进程、接上原来的会话。
   * 给「只在起进程时读一次」的东西变了的时候用（活单分到的编号，adr-036 §11）。一轮正在跑的不动
   */
  restart(id: string): void {
    if (!this.entries.get(id)?.live.busy) this.park(id);
  }

  protected stored(id: string): StoredSession {
    const s = this.d.store.get(id);
    if (!s) throw new ApiError(ERRORS.chatSessionNotFound, { id });
    return s;
  }

  /**
   * 这个对话以前有过别的轮次。正在跑的这一轮不算：它的 turnStart 在起进程之前就记了（send）。
   * 记录长的不数，早就有过
   */
  private hadTurns(id: string): boolean {
    const e = this.entries.get(id);
    e?.recorder.flush();
    if (this.d.store.count(id) >= TURN_SCAN) return true;
    const turns = this.d.store
      .read(id)
      .filter((x) => x.type === "turnStart").length;
    return turns > (e?.live.busy ? 1 : 0);
  }

  /** 给界面看的配置项：进程连着就是存着的那份，没连着换成模型表里最新的选项（freshConfig） */
  protected configOf(s: StoredSession): SessionMeta["config"] {
    if (this.entries.get(s.id)?.live.connected) return s.config;
    return freshConfig(this.d.agentSettings?.catalogOf?.(s.agent), s.config);
  }

  protected view(s: StoredSession): SessionMeta {
    const e = this.entries.get(s.id);
    const { acpId: _a, chosen: _c, mount: _m, mark: _k, ...rest } = s;
    const meta: SessionMeta = {
      ...rest,
      config: this.configOf(s),
      status: e?.status ?? "idle",
    };
    // 切了模型，有的 agent 要等下一句才报新窗口（codex）：见过这个模型就先按见过的显示
    const size = windowOf(
      this.d.agentSettings?.catalogOf?.(s.agent),
      meta.config,
    );
    if (meta.usage && size) meta.usage = { ...meta.usage, size };
    const line = readCompactAt(s.chosen[COMPACT_KEY]);
    if (line !== undefined) meta.compactAt = line;
    if (e?.error) meta.error = e.error;
    return meta;
  }

  protected append(id: string, events: ChatEvent[]): void {
    const from = this.d.store.append(id, events);
    this.d.events.publish("sessions.event", { sessionId: id, from, events });
  }

  protected entry(id: string): Entry {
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
        hadTurns: () => this.hadTurns(id),
        record: (e, now) => {
          recorder.add(e, now);
          if (e.type === "tool") this.hooks?.tool?.(id, e.tool);
        },
        meta: (raw) => {
          // 主人起过名，agent 报来的标题不再盖掉它（找茬 C01）
          const { title, ...rest } = raw;
          const patch =
            title !== undefined && this.stored(id).named ? rest : raw;
          put(patch);
          if (patch.config)
            this.d.agentSettings?.observe(
              this.stored(id).agent,
              patch.config,
              entry.live.hello?.version,
            );
          if (patch.usage)
            this.d.agentSettings?.observeWindow?.(
              this.stored(id).agent,
              this.stored(id).config,
              patch.usage.size,
            );
          this.changed(id);
        },
        status: (status) => {
          if (status === entry.status && !entry.error) return;
          const from = entry.status;
          entry.status = status;
          delete entry.error;
          this.changed(id);
          // 一轮结束的那种由 turnEnded 管（那里知道是怎么收场的）
          if (status === "ready" && (from === "starting" || from === "waiting"))
            this.freed(id);
        },
        mcpServers: (http) => {
          const token = this.d.mounts.ensure(
            `session ${id}`,
            this.stored(id).mount,
          );
          put({ mount: token });
          return this.d.mounts.servers(token, http);
        },
        cwd: () => this.launchDir(id),
        ready: () => this.spaceReady(id),
        idleMs: this.d.idleMs,
        compactAt: () => readCompactAt(this.stored(id).chosen[COMPACT_KEY]),
        ...(this.d.quietMs === undefined ? {} : { quietMs: this.d.quietMs }),
        ...(this.d.stopGraceMs === undefined
          ? {}
          : { stopGraceMs: this.d.stopGraceMs }),
        ...(this.d.startMs === undefined ? {} : { startMs: this.d.startMs }),
        ...(this.d.bridge
          ? { bridge: () => this.d.bridge?.(this.stored(id)) }
          : {}),
        ...(this.d.projectEnv
          ? { env: () => this.d.projectEnv?.(this.stored(id)) }
          : {}),
        turnEnd: (stop) => this.turnEnded(id, stop),
        route: (ask, signal) => this.hooks?.route(id, ask, signal),
        settle: (state) => this.hooks?.settle(id, state),
        nativeAgent: () => this.hooks?.nativeAgent(id),
      }),
    };
    this.entries.set(id, entry);
    return entry;
  }

  protected failed(id: string, err: unknown): void {
    const e = this.entries.get(id);
    if (!e) return;
    const event = failure(err);
    e.status = "error";
    e.error = event.key;
    e.recorder.add(event, true);
    this.changed(id);
  }

  /** 推整张清单：同一拍里改了几次（用量、配置、状态一起来）只推一次 */
  /**
   * 元数据变了。给了 id 是「这一个对话变了」（状态、用量、标题、配置）：只推它那一条（sessions.meta）；
   * 不给是清单本身变了（新建、删除）：推整张（sessions.changed）。同一拍里的多次并成一次。
   * 一轮对话里状态要翻四五次、用量一直在变，每次推整张清单（连每个对话的全部配置选项）既大又挤占补发窗口。
   */
  protected changed(id?: string): void {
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

/**
 * 别人派来的对话存盘里多带的几样：别的 agent 派的下级（adr-026）有上级、记着这一路活还在做；
 * 外部管理者派的活单（adr-036）没有上级，记管理者的编号。自己的工作区两种都可以有
 */
export function childFields(child?: {
  parent?: string;
  manager?: string;
  jobId?: string;
  role?: string;
  step?: string;
  cwd?: string;
  branch?: string;
}): Partial<StoredSession> {
  if (!child) return {};
  const out: Partial<StoredSession> = {};
  if (child.parent)
    Object.assign(out, { parent: child.parent, job: "working" });
  if (child.manager) out.manager = child.manager;
  if (child.jobId) out.jobId = child.jobId;
  if (child.role) out.role = child.role;
  if (child.step) out.step = child.step;
  if (child.cwd)
    Object.assign(
      out,
      { cwd: child.cwd },
      child.branch ? { branch: child.branch } : {},
    );
  return out;
}
