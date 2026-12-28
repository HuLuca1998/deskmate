import { randomUUID } from "node:crypto";
import { hintAsks } from "../../chat/acp/normalize.ts";
import { AGENTS } from "../../chat/agents/index.ts";
import { type Access, accessOf } from "../../chat/dispatch/access.ts";
import { gitInfo, hostName, instructionFiles } from "../../chat/environment.ts";
import { message } from "../../chat/live-launch.ts";
import type { StoredSession } from "../../chat/store.ts";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import type { Attachment } from "../../contract/chat/attachments.ts";
import { withCompact } from "../../contract/chat/compact.ts";
import type { AskContent, ChatEvent } from "../../contract/chat/events.ts";
import type { McpCall } from "../../contract/chat/tool-views.ts";
import {
  AGENT_IDS,
  type AgentId,
  type AgentInfo,
  type Environment,
  type KeptSpace,
  type SessionDetail,
  type SessionMeta,
} from "../../contract/chat/views.ts";
import type { ToolOrigin } from "../../mcp/plugin-tools.ts";
import {
  openChatSpace,
  renameChatSpace,
  type SpaceWish,
  slugOf,
} from "./chat-space.ts";
import { type ContextAsk, gatherContext } from "./context.ts";
import {
  findReceipt,
  type ReceiptRunner,
  reasonOf,
  receiptNote,
} from "./receipts.ts";
import { SessionSpaces } from "./session-spaces.ts";
import { descendants, openTurn } from "./session-tree.ts";

/**
 * 对话（内核五样里的「会话」，adr-017）：建、删、列、发一轮、停、改配置、归档；每个开着的对话一个 LiveSession。
 * 内容经 Recorder 攒 100 毫秒写进 .jsonl 并推 sessions.event；单个对话的元数据变了推那一条 sessions.meta，清单增删推整张 sessions.changed（同一拍里的多次并成一次）。
 */

/**
 * 网关等主人答一张工具批准卡最多等多久：比 agent 自己的工具超时短（codex、agy 都在一分钟上下），
 * 到点先回一句「主人还没答」，不让 agent 那头超时成一条看不懂的错误
 */
const TOOL_ASK_MS = 45_000;

import {
  childFields,
  type Mounts,
  SessionCore,
  type SessionDeps,
  type SessionHooks,
} from "./service-core.ts";
import {
  type GatewayTool,
  type ToolAnswer,
  toolAnswer,
  toolAsk,
} from "./tool-ask.ts";

export type { Mounts, SessionDeps, SessionHooks };

export class SessionService extends SessionCore {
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

  /** 回执交给插件去撤回 / 恢复：装配时填（agent-stack-core.ts），没填就没有可撤回的 */
  receipts: ReceiptRunner | undefined;
  /** 开场带入（adr-027 §9.1）：开着 permissions.context 的插件、怎么问它们；装配时填 */
  contextPlugins: (() => string[]) | undefined;
  askContext: ContextAsk | undefined;
  private readonly spaces = new SessionSpaces({
    store: this.d.store,
    projects: this.d.projects,
    chatSpaces: this.d.chatSpaces,
    note: (id, event) => this.note(id, event),
    cwdOf: (id) => this.cwdOf(id),
  });

  /** 这个对话还没说过话：只在记录短的时候读一遍 */
  private isFirstTurn(id: string): boolean {
    this.entry(id).recorder.flush();
    const n = this.d.store.count(id);
    return (
      n === 0 ||
      (n < 200 && !this.d.store.read(id).some((e) => e.type === "user"))
    );
  }

  /** 下一轮要附给 agent 的话 */
  private readonly notes = new Map<string, string[]>();

  /** MCP 挂载属于哪个对话：插件的工具被调时宿主告诉它是谁在调（adr-022 §4） */
  originOfMount(token: string): ToolOrigin | undefined {
    const s = this.d.store.list().find((x) => x.mount === token);
    if (!s) return undefined;
    const name = this.projectName(s.projectId);
    // 对等通信还没做：对话都是主人自己的（adr-027 §9.3）
    return {
      session: s.id,
      project: s.projectId,
      ...(name ? { projectName: name } : {}),
      agent: s.agent, // 插件接口 3.0：插件没有常驻，不能再靠开场带入时记下来
      audience: "owner",
    };
  }

  /** 项目名给插件看（不给路径）；项目没了回 undefined */
  private projectName(id: string): string | undefined {
    try {
      return this.d.projects().get(id).name;
    } catch {
      return undefined;
    }
  }

  /**
   * 主人点了回执的撤回 / 恢复（adr-027 §9.4）：找到那次调用的插件和回执，交给插件；
   * 做完记一条 receipt 事件，下一轮给 agent 附一句。插件没在跑、做不成回 50212。
   */
  async undoReceipt(
    id: string,
    call: string,
    action: "undo" | "redo",
  ): Promise<void> {
    this.stored(id);
    const { recorder } = this.entry(id);
    recorder.flush();
    const target = findReceipt(this.d.store.read(id), call);
    if (!target || !this.receipts)
      throw new ApiError(ERRORS.chatReceiptNotFound, { call });
    const r = await this.receipts(target.plugin, action, target.receipt);
    if (r.isError)
      throw new ApiError(ERRORS.chatReceiptFailed, { detail: reasonOf(r) });
    recorder.add(
      {
        t: Date.now(),
        type: "receipt",
        call,
        state: action === "undo" ? "undone" : "redone",
      },
      true,
    );
    const notes = this.notes.get(id) ?? [];
    this.notes.set(id, [...notes, receiptNote(action, target.title)]);
  }

  /** 对话的 MCP 挂载令牌（还没连过进程的没有） */
  mountOf(id: string): string | undefined {
    return this.d.store.list().find((x) => x.id === id)?.mount;
  }

  /** 网关的一次调用记进挂载所属的对话（adr-028 §5）；不属于哪个对话的（命令行挂的）不记 */
  recordCall(token: string, call: McpCall): void {
    const session = this.originOfMount(token)?.session;
    if (session)
      this.entry(session).recorder.add(
        { t: Date.now(), type: "mcp", call },
        true,
      );
  }

  /**
   * MCP 网关要主人点头（工具没设成「直接用」）：在调用它的那个对话里开一张权限卡。
   * 挂载不属于哪个连着进程的对话（命令行挂的）回 undefined，网关照旧让主人去设置里放行。
   */
  async askTool(
    token: string,
    tool: GatewayTool,
    waitMs = TOOL_ASK_MS,
  ): Promise<ToolAnswer | undefined> {
    const session = this.originOfMount(token)?.session;
    const live = session ? this.entries.get(session)?.live : undefined;
    if (!live || !session) return undefined;
    // 这个对话的权限档是「完全放开」（product.md 第 107 条 2026-12-28 补记）：不再就地问，放行这一次，
    // 不改成「直接用」，换回别的档照旧问；插件要求永远每次问的工具不受影响
    if (!tool.noAlways && this.access(session) === "full") return "once";
    return toolAnswer(
      await live.askOwner(toolAsk(tool), AbortSignal.timeout(waitMs)),
      tool.noAlways === true,
    );
  }

  /** 新建：先查装没装，再起进程（后台，拿到模型、模式这些配置项给界面选） */
  async create(
    projectId: string,
    agent: AgentId,
    child?: {
      /** 别的 agent 派的下级（adr-026）；外部管理者派的活单没有上级，带 manager（adr-036） */
      parent?: string;
      manager?: string;
      jobId?: string;
      role?: string;
      step?: string;
      chosen?: Record<string, string>;
      cwd?: string;
      branch?: string;
    },
    wish?: SpaceWish,
  ): Promise<SessionMeta> {
    const project = this.d.projects().get(projectId);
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
      ...childFields(child),
    };
    // 主对话自己的工作区（adr-031 §4）：要在起进程之前开好
    const space = child
      ? {}
      : await openChatSpace(this.d.chatSpaces, project, s.id, wish);
    this.d.store.put({ ...s, ...space.fields });
    if (space.notice)
      this.note(s.id, { t: now, type: "notice", text: space.notice });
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
    // 记录里有一轮没收尾、进程却没在跑（app 重启、进程被关时正好在跑）：补记停下，界面不再一直「工作中」。
    // 第一轮还在问插件要开场文字的那一小会儿也算在跑（live.busy）：那时话还没发给 agent，不能补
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
      // 在自己的工作区里就看工作区的分支（adr-031 §4）
      gitInfo(this.cwdOf(id)),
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
      config: this.configOf(s),
      mcpTools,
    };
    if (git) env.git = git;
    const cwd = this.cwdOf(id);
    if (cwd !== project.path) env.cwd = cwd;
    if (s.base) env.base = s.base;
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

  /** 记下这个已归档的对话是跟着哪个上级一起归档的（恢复上级时一起恢复） */
  sweptWith(id: string, lead: string): void {
    const s = this.d.store.get(id);
    if (s?.archivedAt !== undefined)
      this.d.store.put({ ...s, archivedWith: lead });
  }

  /** 主人给这家 agent 设的默认配置（新对话会用的那一份）；派下级时要和角色里写的合起来看 */
  defaultChosen(agent: AgentId): Record<string, string> {
    return { ...this.d.agentSettings?.chosenFor(agent) };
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

  /** agent 进程号（停一轮时收它起的进程，adr-036 §8.3）；没进程、进程内的假 agent 回 undefined */
  pidOf(id: string): number | undefined {
    return this.entries.get(id)?.live.pid;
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
  send(
    id: string,
    text: string,
    notice?: { from?: string },
    files: readonly Attachment[] = [],
  ): SessionMeta {
    const s = this.stored(id);
    const { live, recorder } = this.entry(id);
    if (live.busy) throw new ApiError(ERRORS.chatBusy);
    if (!notice) this.hooks?.ownerSpoke?.(id);
    live.endAside();
    const now = Date.now();
    const first = this.isFirstTurn(id);
    const { refs, attach } = this.extras(id, text, files, !!notice);
    // 归档的对话再说话就回到活跃里
    const { archivedAt: _, ...rest } = s;
    this.d.store.put({
      ...rest,
      title:
        s.title ||
        (text || files[0]?.name || "").replace(/\s+/g, " ").trim().slice(0, 80),
      updatedAt: now,
    });
    // 第一条消息：工作区的分支换成看得懂的名字（adr-031 §4），不等它
    if (first)
      void renameChatSpace(this.d.chatSpaces, s, slugOf(text)).then((to) => {
        const now2 = this.d.store.get(id);
        if (to && now2) this.d.store.put({ ...now2, branch: to });
      });
    recorder.add(
      notice
        ? notice.from === undefined
          ? { t: now, type: "notice", text }
          : { t: now, type: "notice", text, from: notice.from }
        : {
            t: now,
            type: "user",
            text,
            ...(files.length ? { files: [...files] } : {}),
            ...(refs.length ? { refs } : {}),
          },
    );
    recorder.add({ t: now, type: "turnStart" }, true);
    // 主人撤回过 agent 的改动：附在这一轮前面告诉它（主人在对话里看不到这几句）
    const notes = this.notes.get(id);
    this.notes.delete(id);
    const before = notes ? `${notes.join("\n")}\n\n` : "";
    const plugins = first ? (this.contextPlugins?.() ?? []) : [];
    if (plugins.length && this.askContext) {
      const name = this.projectName(s.projectId);
      // 第一轮：先问插件要开场文字（每家限时 800 毫秒），再发；等的时候这一轮已经算在跑
      const opening = gatherContext(plugins, this.askContext, {
        session: id,
        project: s.projectId,
        ...(name ? { projectName: name } : {}),
        agent: s.agent,
        audience: "owner",
      })
        .catch(() => undefined)
        .then((got) => {
          // 等的时候归档、删除了的不再记
          const at = this.d.store.get(id);
          if (got && at && at.archivedAt === undefined)
            recorder.add(
              { t: Date.now(), type: "context", sources: got.sources },
              true,
            );
          return `${got?.prefix ?? ""}${before}`;
        });
      void live.prompt(text, attach, opening);
    } else void live.prompt(text, attach, before);
    this.changed(id);
    return this.view(this.stored(id));
  }

  /**
   * 引导（product.md 第 156 条）：主人的话不等这一轮跑完，当场送进正在跑的这一轮，记成带 steer 的一句。
   * 没有一轮在跑就是正常的一轮；这一轮现在收不了（还在起进程、正在压缩、这家不会）抛 chatSteerFailed，话没丢，界面留在队里
   */
  async steerTurn(
    id: string,
    text: string,
    files: readonly Attachment[] = [],
  ): Promise<SessionMeta> {
    this.stored(id);
    const e = this.entries.get(id);
    if (!e?.live.busy) return this.send(id, text, undefined, files);
    // 这一轮主人的话还没发出去（等开场文字、正在压缩）：现在送进去会并进 /compact，或压缩一停就丢了
    if (e.live.unsent) throw new ApiError(ERRORS.chatSteerFailed);
    const { refs, attach } = this.extras(id, text, files, false);
    // 附件按这家收得下的转（adr-033 §5）：一轮在跑，握手早回来了
    const caps = e.live.hello;
    const extra = caps && attach?.(caps);
    const got = await e.live.steer(
      `${text}${extra?.tail ?? ""}`,
      extra?.blocks,
    );
    if (got !== "injected") throw new ApiError(ERRORS.chatSteerFailed);
    const now = Date.now();
    e.recorder.add(
      {
        t: now,
        type: "user",
        text,
        steer: true,
        ...(files.length ? { files: [...files] } : {}),
        ...(refs.length ? { refs } : {}),
      },
      true,
    );
    // 等的时候被删掉的不再动存盘
    const s = this.d.store.get(id);
    if (s) this.d.store.put({ ...s, updatedAt: now });
    this.changed(id);
    return this.view(this.stored(id));
  }

  /** owner：主人自己点的停止（接口来的）；别的 agent、Deskmate 自己停的不带 */
  async cancel(id: string, owner = false): Promise<void> {
    this.stored(id);
    if (owner) this.hooks?.ownerStopped?.(id);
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
      /** 压缩线（token 数）；null 是回到自动 */
      compactAt?: number | null;
    },
  ): Promise<SessionMeta> {
    if (patch.archived === true && this.stored(id).archivedAt === undefined)
      await this.hooks?.archiving(id);
    let s = this.stored(id);
    if (patch.title !== undefined) {
      // 起了名就记下来以主人的为准；清空了名字，agent 又可以起
      const { named: _drop, ...rest } = s;
      s = patch.title
        ? { ...rest, title: patch.title, named: true }
        : { ...rest, title: patch.title };
    }
    // 先查完参数再动进程：参数不对时什么都不变
    const archiving = patch.archived === true && s.archivedAt === undefined;
    if (archiving) s = { ...s, archivedAt: Date.now() };
    else if (patch.archived === false) {
      const { archivedAt: _, archivedWith: _with, ...rest } = s;
      s = rest;
    }
    if (patch.compactAt !== undefined)
      s = { ...s, chosen: withCompact(s.chosen, patch.compactAt) };
    const c = patch.config;
    if (c) {
      // 按主人看到的那份查：没连着进程时是模型表里最新的选项，选中的记进 chosen，进程起来后照着设
      const shown = this.configOf(s);
      if (
        !shown
          .find((o) => o.id === c.id)
          ?.choices.some((x) => x.value === c.value)
      )
        throw new ApiError(ERRORS.invalid, { field: "config.value" });
      s = {
        ...s,
        chosen: { ...s.chosen, [c.id]: c.value },
        config: shown.map((o) =>
          o.id === c.id ? { ...o, value: c.value } : o,
        ),
      };
    }
    this.d.store.put(s);
    if (archiving) {
      this.park(id);
      await this.hooks?.archived?.(id);
      await this.spaces.close(id);
    } else if (patch.archived === false) {
      await this.spaces.reopen(id);
      // 跟着它一起被归档的下级一起回来：不然上级恢复了，底下整棵树还归档着，「已归档」里又只列顶层对话，找不回来。
      // 主人在那之前单独归档过的下级（没有这个标记）不动
      for (const c of this.d.store.list())
        if (c.archivedWith === id && c.archivedAt !== undefined)
          await this.update(c.id, { archived: false }).catch(() => undefined);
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

  keptSpaces(projectId: string): Promise<KeptSpace[]> {
    return this.spaces.kept(projectId);
  }

  deleteKeptSpace(projectId: string, dir: string): Promise<KeptSpace[]> {
    return this.spaces.deleteKept(projectId, dir);
  }

  sweepSpaces(): Promise<void> {
    return this.spaces.sweep();
  }

  protected override spaceReady(id: string): Promise<void> {
    return this.spaces.ready(id);
  }

  delete(id: string): SessionMeta[] {
    this.removeTree(this.stored(id));
    this.changed();
    return this.list();
  }

  /**
   * 删一个对话，连同它派出去的全部下级：以前只删它自己，下级接着跑、接着花 token，
   * 它们的工作区、调用记录、目标都没人收。
   */
  private removeTree(gone: StoredSession): void {
    const below = descendants(this.d.store.list(), gone.id);
    // 收下级那一步出了岔子也要把记录删完：删到一半停下，留下的是没有上级、没有项目的孤儿
    let helpers: Promise<void> | undefined;
    try {
      helpers = this.hooks?.removing?.(gone.id, below) ?? undefined;
    } catch {
      helpers = undefined;
    }
    // 干净的工作区一起清；不干净的留在磁盘上，在项目的「留着的工作区」里还看得到。等下级的先收完
    if (!gone.parent && gone.cwd) {
      const closing = this.spaces.closer(gone);
      void (helpers ?? Promise.resolve()).catch(() => undefined).then(closing);
    }
    for (const s of [...below, gone]) {
      this.drop(s);
      this.onRemoved?.(s.id);
    }
  }

  /** 项目移除了：它的对话一起删 */
  removeProject(projectId: string): void {
    const gone = this.d.store.list().filter((s) => s.projectId === projectId);
    // 从主对话删起，下级跟着它们走；剩下的（上级在别的项目里的）再单删
    for (const s of gone)
      if (!s.parent && this.d.store.get(s.id)) this.removeTree(s);
    for (const s of gone) if (this.d.store.get(s.id)) this.removeTree(s);
    if (gone.length > 0) this.changed();
  }
}
