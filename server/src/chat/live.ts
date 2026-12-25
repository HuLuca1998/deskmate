import { randomUUID } from "node:crypto";
import type { AskContent, ChatEvent } from "../contract/chat/events.ts";
import { isRec } from "../contract/chat/shape.ts";
import type { ConfigOption, SessionStatus } from "../contract/chat/views.ts";
import { readyChildEnv } from "../env/child-env.ts";
import type { OwnerService, Settled } from "../modules/owner/service.ts";
import { AgentLink, type SteerOutcome } from "./acp/link.ts";
import {
  formAsk,
  type MetaPatch,
  normalizeUpdate,
  permissionAsk,
  toolPatch,
} from "./acp/normalize.ts";
import type { Launch, Transport } from "./acp/process.ts";
import { loadAcp } from "./acp/sdk.ts";
import { AGENTS, type AgentAdapter } from "./agents/index.ts";
import type { ContentBlock, PromptCaps } from "./attachments.ts";
import { launchEnv, sessionSetup } from "./live-launch.ts";
import type { StoredSession } from "./store.ts";

/**
 * 一个对话正连着的 agent 进程（adr-017 §3、§5、§7）：起进程、握手、新建或接上会话、跑一轮、
 * 把权限请求和提问表单变成主人请求、闲着太久就关掉。进程退了，名下没答的请求一律失效。
 *
 * 轮外的话：codex 的提问不挡住这一轮（这一轮先结束），主人答完它不等新的 prompt 就接着说。
 * 没有一轮在跑时来了消息，就记一个 turnStart 当「隐含的一轮」，安静 QUIET_MS 后记 turnEnd，
 * 界面照常显示「工作中」，不会出现没有着落的半截内容（2026-12-04 真 codex 实测）。
 */

export interface LiveDeps {
  launch: Launch;
  version: string;
  owner: OwnerService;
  /** 存盘里的这个对话（每次取最新的） */
  stored(): StoredSession;
  /** 记一条事件；now 要马上推 */
  record(event: ChatEvent, now?: boolean): void;
  meta(patch: MetaPatch & { acpId?: string }): void;
  status(status: SessionStatus): void;
  /** 这个对话的 MCP 挂载（ACP mcpServers 的写法），按 agent 支不支持 http 挑 */
  mcpServers(http: boolean): unknown[];
  cwd(): string;
  /** 起进程前要备好的（工作目录被清掉了就重开，adr-031 §5）；出错不挡起进程 */
  ready?(): Promise<void>;
  idleMs: number;
  quietMs?: number;
  /** 点了停止之后等 agent 多久，到点还在跑就关连接（测试调短） */
  stopGraceMs?: number;
  /**
   * 派活走 Deskmate 时（adr-026 §3.2）每次开进程问一遍：要追加的系统提示词（规矩、角色），
   * 和留给这家 agent 写文件的目录（拦自带子 agent 的钩子之类）。不给这个函数、或回 undefined，就是老样子
   */
  bridge?(): { systemPrompt?: string; agentDir?: string } | undefined;
  /** 起进程时多放进环境的（项目环境变量的值，adr-031 §2）；不放进对话、不进系统提示词 */
  env?(): Promise<Record<string, string> | undefined> | undefined;
  /** 主人给这个对话定的压缩线（token 数）；没定回 undefined，由 agent 自己定 */
  compactAt?(): number | undefined;
  /** 硬开关漏了：这家 agent 还是用了自带的子 agent（适配认出来的） */
  nativeAgent?(): void;
  /** 一轮结束了（含轮外的话说完）：记录已经记好 */
  turnEnd?(stop: string): void;
  /**
   * 这个请求不找主人、改交给别人答（adr-026 §3.5：子对话的决策交给上级 agent）：回那个答复；
   * 回 undefined 照旧开卡片等主人。卡片和答复照样记在这个对话里
   */
  route?(ask: AskContent, signal: AbortSignal): Promise<Settled> | undefined;
  /** 名下没答的请求一并作废（这一轮停了、进程没了）：改交出去的那些由接手的一方收掉 */
  settle?(state: "expired" | "cancelled"): void;
}

const QUIET_MS = 3000;
/** 两家都认的压缩命令 */
const COMPACT = "/compact";
/** 点了停止之后给 agent 自己收尾的时间 */
const STOP_GRACE_MS = 10_000;

export class LiveSession {
  private readonly d: LiveDeps;
  /** 对话 id：删掉之后 stored() 会抛错，晚到的回调（定时器、收尾）用这个 */
  private readonly id: string;
  private link: AgentLink | undefined;
  private opening: Promise<AgentLink> | undefined;
  /** 握过手、还在接会话的那条连接（只为读 hello） */
  private handshaken: AgentLink | undefined;
  /** 起了进程、握手还没回来的那一段：手里只有进程 */
  private launching: Transport | undefined;
  private running = false;
  /** 一轮进行中并进来的话（whenBusy 是 merge 的那家）：先回来的那一轮不算结束，等它们都回来 */
  private merged: Promise<string>[] = [];
  /** 这一轮的 turnEnd 已经记了（主人关掉时当场记的），收尾时不再记 */
  private ended = false;
  /** 轮外的话正在来：quiet 到点记 turnEnd */
  private quiet: NodeJS.Timeout | undefined;
  /** load 回放期间的消息不记（记录我们自己存着） */
  private replaying = false;
  /** 自己关的：退出时不当成出错 */
  private closing = false;
  /** 这一轮里主人点过停止（进程还没起好时没有连接可通知，起好后凭它不再发话） */
  private stopAsked = false;
  /** 点了停止、agent 到点还没停，连接是我们关掉的：不算出错 */
  private stopForced = false;
  private stopGuard: NodeJS.Timeout | undefined;
  /** 这一轮里进程自己退出过：出错已经记了，prompt 那头不再记一遍 */
  private exited = false;
  private waiting = 0;
  private idle: NodeJS.Timeout | undefined;
  /** 系统提示词没处放（agent 不认标准字段、适配也没给写法）：拼在下一句话前面，只拼一次 */
  private preface: string | undefined;
  /** 这个进程起的时候带的压缩线：改过之后要重起才认 */
  private compactAt: number | undefined;

  constructor(deps: LiveDeps) {
    this.d = deps;
    this.id = deps.stored().id;
  }

  get busy(): boolean {
    return this.running;
  }

  /** 进程连着（会话已经接上）：这时对话存的配置项就是 agent 刚报的 */
  get connected(): boolean {
    return this.link !== undefined;
  }

  /** 握手回的信息；正在接会话、设配置项时（link 还没登记）也拿得到 */
  get hello(): AgentLink["hello"] | undefined {
    return (this.link ?? this.handshaken)?.hello;
  }

  /** 连上（已经连着就直接回）：起进程、握手、新建或接上会话、重设主人选过的配置项 */
  /** agent 进程号（adr-036 §8.3） */
  get pid(): number | undefined {
    return this.link?.pid;
  }

  ensure(): Promise<AgentLink> {
    if (this.link) return Promise.resolve(this.link);
    this.opening ??= this.open().finally(() => {
      this.opening = undefined;
    });
    return this.opening;
  }

  private async open(): Promise<AgentLink> {
    const d = this.d;
    this.closing = false;
    // 上一次握过手的连接不留到这一次：留着的话，这次握手挂住时强停会去关那条早就没了的旧连接，新起的进程没人收
    this.handshaken = undefined;
    d.status("starting");
    await d.ready?.().catch(() => undefined);
    const s = d.stored();
    let opened: AgentLink | undefined;
    const agent = this.agent;
    const bridge = d.bridge?.();
    // 项目环境变量、不许用自带子 agent 的开关、压缩线：只差进环境（以主人 shell 的那份为底，process.ts 再并）
    this.compactAt = d.compactAt?.();
    const env = launchEnv(agent, {
      base: await readyChildEnv(),
      project: await d.env?.(),
      bridged: bridge !== undefined,
      compactAt: this.compactAt,
    });
    await loadAcp();
    // 握手回来之前连接还没交到手里：先把进程记着，握手挂住时强停、关闭才收得到它
    const transport = d.launch(
      env ? { command: agent.command, args: agent.args, env } : agent,
      d.cwd(),
    );
    this.launching = transport;
    let link: AgentLink;
    try {
      link = await AgentLink.open(
        transport,
        {
          update: (p) => this.onUpdate(p),
          permission: (p, signal) => this.onPermission(p, signal),
          elicit: (p, signal) => this.onElicit(p, signal),
          exit: (detail) => this.onExit(opened, detail),
        },
        d.version,
      );
    } finally {
      this.launching = undefined;
    }
    opened = link;
    this.handshaken = link;
    // 主人在起进程途中归档、删掉了（close()）：不再往下接，进程关掉
    const alive = () => {
      if (this.closing) throw new Error("closed while opening");
    };
    try {
      alive();
      const servers = d.mcpServers(link.hello.http);
      const setup = sessionSetup(agent, bridge);
      let config: ConfigOption[] | undefined;
      if (s.acpId) {
        this.replaying = true;
        config = await link
          .reopen(s.acpId, d.cwd(), servers, setup)
          .catch(() => undefined);
        this.replaying = false;
        // 卡在接旧会话时被强停（连接被关掉了）：不是接不上，上下文没丢——不记「不记得了」，这一轮照停下收
        if (!config && this.stopForced)
          throw new Error("stopped while opening");
        // agent 那边接不上旧会话（不支持、或那个会话没了）：开个新的，告诉主人之前的上下文它不记得了
        if (!config)
          d.record({
            t: Date.now(),
            type: "error",
            key: "err.chat.contextLost",
          });
      }
      alive();
      if (config) d.meta({ config });
      else {
        const got = await link.newSession(d.cwd(), servers, setup);
        alive();
        // 新会话里系统提示词没处放：拼进第一句话（接上的旧会话当初已经拼过，在它的上下文里）
        if (!link.carries(setup)) this.preface = setup?.systemPrompt;
        config = got.config;
        d.meta({ acpId: got.sessionId, config });
      }
      // resume / load 之后配置回到默认值（adr-002）：主人选过的重新设一遍
      let current: ConfigOption[] = config;
      for (const [id, value] of Object.entries(d.stored().chosen)) {
        const now = current.find((c) => c.id === id);
        if (
          !now ||
          now.value === value ||
          !now.choices.some((c) => c.value === value)
        )
          continue;
        const next: ConfigOption[] | undefined = await link
          .setConfig(this.acpId, id, value)
          .catch(() => undefined);
        alive();
        if (next) {
          current = next;
          d.meta({ config: next });
        }
      }
    } catch (err) {
      // 不动 closing：它的意思是「主人关的」。以前出错也借它，结果建会话失败（没登录、配置被拒）
      // 被 prompt() 记成「已停止」，主人看不到出错原因
      link.close();
      throw err;
    }
    this.link = link;
    this.report();
    this.armIdle();
    return link;
  }

  /** 这个对话用的那家 agent 的适配（怎么起、标准之外的写法） */
  private get agent(): AgentAdapter {
    return AGENTS[this.d.stored().agent];
  }

  private get acpId(): string {
    return this.d.stored().acpId ?? "";
  }

  /** 状态以现在的情况为准：有卡片在等 > 一轮在跑（含轮外的话）> 连着 */
  private report(): void {
    const working = this.running || this.quiet !== undefined;
    this.d.status(
      this.waiting > 0
        ? "waiting"
        : working
          ? "running"
          : this.link
            ? "ready"
            : "idle",
    );
  }

  /** 轮外的话结束了（或主人又说话了）：补上 turnEnd */
  endAside(): void {
    if (!this.quiet) return;
    clearTimeout(this.quiet);
    this.quiet = undefined;
    this.d.record({ t: Date.now(), type: "turnEnd", stop: "end_turn" }, true);
    this.report();
    this.d.turnEnd?.("end_turn");
  }

  /**
   * 跑一轮：调用方已经记了用户的话和 turnStart。
   * attach：附件按这家报的能力转成内容块（adr-033 §5），握完手才知道能力，所以交一个函数进来
   */
  async prompt(
    text: string,
    attach?: (caps: PromptCaps) => { blocks: ContentBlock[]; tail: string },
  ): Promise<void> {
    const d = this.d;
    this.running = true;
    this.ended = false;
    this.stopAsked = false;
    this.stopForced = false;
    this.exited = false;
    clearTimeout(this.idle);
    let stop = "error";
    try {
      this.refresh();
      const link = await this.ensure();
      this.report();
      if (!this.stopAsked && this.overLine()) await this.compact(link);
      // 进程还在起的时候主人就点了停止：那时没有连接可通知，这里接住，不把这句话发出去
      // 这一句真发出去了才算拼过：途中点了停止、发的时候出错都留着，下一句还带
      const preface = this.preface;
      const extra = this.stopAsked ? undefined : attach?.(link.hello);
      const said = `${text}${extra?.tail ?? ""}`;
      stop = this.stopAsked
        ? "cancelled"
        : text.trim() === COMPACT && !preface
          ? await this.compact(link)
          : await link
              .prompt(
                this.acpId,
                preface === undefined ? said : `${preface}\n\n${said}`,
                extra?.blocks,
              )
              .then((r) => {
                if (preface !== undefined) this.preface = undefined;
                return r;
              });
      // 并进来的话（adr-036 §4.4）：agy 收到一轮中途的话时上一轮先以正常结束收场，再接着干；等它们都回来才算这一轮结束
      while (this.merged.length > 0) {
        const next = this.merged.shift();
        if (next) stop = await next;
      }
    } catch (err) {
      // 主人那边关的（归档、删除）、点了停止后被强停的：这一轮算停下，不记成出错
      if (this.closing || this.stopForced) stop = "cancelled";
      // 进程中途退出的 onExit 已经记过一条，不再记第二条
      else if (!this.exited)
        d.record({
          t: Date.now(),
          type: "error",
          key: "err.chat.agentFailed",
          detail: message(err),
        });
    } finally {
      this.running = false;
      clearTimeout(this.stopGuard);
      // 这一轮中途出错时并进来的话还没等完：丢掉，别让它们的结果算到下一轮头上
      this.merged = [];
      if (!this.ended) d.record({ t: Date.now(), type: "turnEnd", stop }, true);
      this.report();
      this.armIdle();
      d.turnEnd?.(stop);
    }
  }

  /** 压缩线改过、而这家只在起进程时读它：放掉旧进程，马上会重新接上同一个会话 */
  private refresh(): void {
    if (
      !this.link ||
      !this.agent.compactEnv ||
      this.compactAt === this.d.compactAt?.()
    )
      return;
    const old = this.link;
    this.link = undefined;
    old.close();
  }

  /** 自己不会按主人的线压缩的那家（没有 compactEnv）：用量过线了没有 */
  private overLine(): boolean {
    const line = this.d.compactAt?.();
    const used = this.d.stored().usage?.used;
    return (
      !this.agent.compactEnv &&
      line !== undefined &&
      used !== undefined &&
      used >= line
    );
  }

  /** 让 agent 压缩上下文；这家自己不出卡的补一张 */
  private async compact(link: AgentLink): Promise<string> {
    const card = (status: "in_progress" | "completed" | "failed") => {
      if (this.agent.compactSilent)
        this.d.record({
          t: Date.now(),
          type: "tool",
          tool: { ...tool, status },
        });
    };
    const tool = {
      id: `compact-${randomUUID()}`,
      title: "Compact conversation",
      kind: "think" as const,
    };
    card("in_progress");
    try {
      const stop = await link.prompt(this.acpId, COMPACT);
      card(stop === "end_turn" ? "completed" : "failed");
      return stop;
    } catch (err) {
      card("failed");
      throw err;
    }
  }

  /** 一轮进行中插话（这家有专门的方法才行，adr-026 §2.5）；没有一轮在跑回 idle，由调用方走正常的一轮 */
  async steer(text: string): Promise<SteerOutcome> {
    if (!this.link || !this.running) return "idle";
    const method = this.agent.steerMethod;
    if (method) return this.link.steer(this.acpId, text, method);
    // 没有插话的方法、但忙时再发一轮话会并进当前轮的（agy，adr-026 §2.5）：直接再发一轮
    if (this.agent.whenBusy === "merge") {
      this.merged.push(this.link.prompt(this.acpId, text).catch(() => "error"));
      return "injected";
    }
    return "failed";
  }

  /** 停下这一轮：没答的卡片回「取消」，再通知 agent */
  async cancel(): Promise<void> {
    this.endAside();
    if (!this.running) return;
    this.stopAsked = true;
    this.d.owner.settleSession(this.id, "cancelled");
    this.d.settle?.("cancelled");
    // agent 不理这条通知（卡死、握手时挂住、MCP 下游不回）就永远停不下来：给它一小会儿，到点还在跑就把连接关掉。
    // 会话在 agent 那边还留着，主人下次说话时接上
    clearTimeout(this.stopGuard);
    this.stopGuard = setTimeout(() => {
      if (!this.running) return;
      const stuck = this.link ?? (this.opening ? this.handshaken : undefined);
      if (stuck) {
        this.stopForced = true;
        stuck.close();
        return;
      }
      // 握手都还没回来就挂住了：连接还没交到手里，直接收进程
      if (this.opening && this.launching) {
        this.stopForced = true;
        this.launching.kill();
      }
    }, this.d.stopGraceMs ?? STOP_GRACE_MS);
    this.stopGuard.unref?.();
    await this.link?.cancel(this.acpId).catch(() => undefined);
  }

  async setConfig(id: string, value: string): Promise<void> {
    const next = await this.link?.setConfig(this.acpId, id, value);
    if (next) this.d.meta({ config: next });
  }

  close(): void {
    clearTimeout(this.idle);
    this.endAside();
    // 一轮跑到一半被关（归档、删除、退出）：当场记下停下，不等进程那边慢慢断开（那之前打开对话会以为还没收尾）
    if (this.running && !this.ended) {
      this.ended = true;
      this.d.record(
        { t: Date.now(), type: "turnEnd", stop: "cancelled" },
        true,
      );
    }
    this.closing = true;
    this.link?.close();
    this.link = undefined;
    // 握手途中被关（归档、删除、退出）：进程还没交到 link 手里，这里收
    this.launching?.kill();
    this.d.owner.settleSession(this.id, "expired");
    this.d.settle?.("expired");
  }

  /** 关掉之后（归档、删除）不再起定时器：这个 LiveSession 已经没人管了 */
  private armIdle(): void {
    if (this.closing) return;
    clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      // 还在跑、有卡片等着、agent 正在轮外说话：过一会儿再看，不然这个进程就再也没人回收
      if (this.running || this.waiting > 0 || this.quiet) return this.armIdle();
      this.close();
      this.report();
    }, this.d.idleMs);
    this.idle.unref?.();
  }

  private onExit(link: AgentLink | undefined, detail: string): void {
    // 握手、接会话途中退出的：open() 自己会抛错
    if (!link || this.link !== link) return;
    this.link = undefined;
    this.exited = true;
    this.endAside();
    this.d.owner.settleSession(this.id, "expired");
    this.d.settle?.("expired");
    if (!this.closing && !this.stopForced)
      this.d.record(
        { t: Date.now(), type: "error", key: "err.chat.agentExited", detail },
        true,
      );
    this.report();
  }

  /**
   * 这条消息是不是别的会话的（adr-026 §3.2）：这条连接上只该有我们开的这一个会话，
   * 带着别的会话 id 来的是这家自带的子会话漏出来的。不记进这个对话、不替它答，当成「用了自带子 agent」上报
   */
  private foreign(params: unknown): boolean {
    const mine = this.acpId;
    if (!isRec(params) || typeof params.sessionId !== "string" || !mine)
      return false;
    if (params.sessionId === mine) return false;
    this.d.nativeAgent?.();
    return true;
  }

  private onUpdate(params: unknown): void {
    if (this.replaying || !isRec(params) || this.foreign(params)) return;
    if (
      this.d.nativeAgent &&
      isRec(params.update) &&
      params.update.sessionUpdate === "tool_call" &&
      this.agent.nativeAgentCall?.(params.update)
    )
      this.d.nativeAgent();
    const { events, meta } = normalizeUpdate(
      params.update,
      Date.now(),
      this.agent,
    );
    if (events.length > 0 && !this.running) {
      if (!this.quiet)
        this.d.record({ t: Date.now(), type: "turnStart" }, true);
      clearTimeout(this.quiet);
      this.quiet = setTimeout(
        () => this.endAside(),
        this.d.quietMs ?? QUIET_MS,
      );
      this.report();
    }
    for (const e of events) this.d.record(e);
    if (Object.keys(meta).length > 0) this.d.meta(meta);
  }

  /** 开一张卡等主人：期间状态是 waiting，agent 撤回请求（signal）就判成取消 */
  private async ask(ask: AskContent, signal: AbortSignal): Promise<Settled> {
    const d = this.d;
    const routed = d.route?.(ask, signal);
    const { id, settled } = routed
      ? { id: randomUUID(), settled: routed }
      : d.owner.open(this.id, ask);
    d.record({ t: Date.now(), type: "ask", id, ask }, true);
    this.waiting += 1;
    this.report();
    // 改交出去的请求由接手的一方自己看 signal
    const onAbort = () => {
      if (!routed) d.owner.close(id, "cancelled");
    };
    signal.addEventListener("abort", onAbort, { once: true });
    const got = await settled;
    signal.removeEventListener("abort", onAbort);
    this.waiting -= 1;
    const t = Date.now();
    d.record(
      got.state === "answered"
        ? { t, type: "answer", id, state: got.state, answer: got.answer }
        : { t, type: "answer", id, state: got.state },
      true,
    );
    this.report();
    return got;
  }

  /** 替别人（MCP 网关）在这个对话里开一张卡等主人；等不到就在 signal 到点时收掉 */
  askOwner(ask: AskContent, signal: AbortSignal): Promise<Settled> {
    return this.ask(ask, signal);
  }

  private async onPermission(params: unknown, signal: AbortSignal) {
    const cancelled = { outcome: { outcome: "cancelled" } };
    const ask = permissionAsk(params, this.agent);
    if (!ask || this.foreign(params)) return cancelled;
    // 这家 agent 调我们网关的工具前自己先问一遍：放行，把关交给网关（它会在对话里问主人），不然主人被问两遍
    if (
      isRec(params) &&
      isRec(params.toolCall) &&
      this.agent.gatewayTool?.(params.toolCall)
    ) {
      const allow =
        ask.kind === "permission"
          ? ask.options.find((o) => o.kind === "allow_once")
          : undefined;
      if (allow)
        return { outcome: { outcome: "selected", optionId: allow.id } };
    }
    // 先把这次工具调用记成一张卡（有的 agent 先问后发 tool_call）
    const tool =
      isRec(params) && isRec(params.toolCall)
        ? toolPatch(params.toolCall, this.agent)
        : undefined;
    if (tool) this.d.record({ t: Date.now(), type: "tool", tool });
    const got = await this.ask(ask, signal);
    return got.state === "answered" && got.answer.kind === "permission"
      ? { outcome: { outcome: "selected", optionId: got.answer.optionId } }
      : cancelled;
  }

  private async onElicit(params: unknown, signal: AbortSignal) {
    const ask = formAsk(params, this.agent);
    if (!ask || this.foreign(params)) return { action: "decline" };
    const got = await this.ask(ask, signal);
    if (got.state !== "answered" || got.answer.kind !== "form")
      return { action: "cancel" };
    const { action, content } = got.answer;
    return content && action === "accept" ? { action, content } : { action };
  }
}

export const message = (err: unknown) =>
  err instanceof Error ? err.message : String(err);
