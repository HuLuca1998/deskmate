import { randomUUID } from "node:crypto";
import type { AskContent, ChatEvent } from "../contract/chat/events.ts";
import { isRec } from "../contract/chat/shape.ts";
import type { ConfigOption, SessionStatus } from "../contract/chat/views.ts";
import type { OwnerService, Settled } from "../modules/owner/service.ts";
import { AgentLink, type SteerOutcome } from "./acp/link.ts";
import {
  formAsk,
  type MetaPatch,
  normalizeUpdate,
  permissionAsk,
  toolPatch,
} from "./acp/normalize.ts";
import type { Launch } from "./acp/process.ts";
import { loadAcp } from "./acp/sdk.ts";
import { AGENTS, type AgentAdapter } from "./agents/index.ts";
import type { ContentBlock, PromptCaps } from "./attachments.ts";
import { COMPACT, CompactGate, compactCard, isCompact } from "./compaction.ts";
import { agentCommand, type Bridge, sessionSetup } from "./start.ts";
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
  /**
   * 派活走 Deskmate 时（adr-026 §3.2）每次开进程问一遍：要追加的系统提示词（规矩、角色），
   * 和留给这家 agent 写文件的目录（拦自带子 agent 的钩子之类）。不给这个函数、或回 undefined，就是老样子
   */
  bridge?(): Bridge | undefined;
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

export class LiveSession {
  private readonly d: LiveDeps;
  /** 对话 id：删掉之后 stored() 会抛错，晚到的回调（定时器、收尾）用这个 */
  private readonly id: string;
  private link: AgentLink | undefined;
  private opening: Promise<AgentLink> | undefined;
  /** 握过手、还在接会话的那条连接（只为读 hello） */
  private handshaken: AgentLink | undefined;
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
  /** 这一轮里进程自己退出过：出错已经记了，prompt 那头不再记一遍 */
  private exited = false;
  private waiting = 0;
  private idle: NodeJS.Timeout | undefined;
  /** 系统提示词没处放（agent 不认标准字段、适配也没给写法）：拼在下一句话前面，只拼一次 */
  private preface: string | undefined;
  /** 要附在主人下一句话前面的（撤回的附言、开场带入）：这一句是 /compact 时留给下一句 */
  private notes = "";
  /** 新开的、一句话还没说过的会话：codex 接不上这种（没落盘），重起进程时直接再开一个 */
  private blank: string | undefined;
  /** 上次压缩之后用量怎么样了 */
  private readonly gate = new CompactGate();
  /** 主人那句还没发出去（在等开场文字、正在压缩）：这时来的插话先放在 held，不抢到前面、不并进 /compact 那一轮 */
  private holding = false;
  private held: string[] = [];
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
    d.status("starting");
    await d.ready?.().catch(() => undefined);
    const s = d.stored();
    let opened: AgentLink | undefined;
    const agent = this.agent;
    const bridge = d.bridge?.();
    // 项目环境变量：只差进环境（以找 agent 时读到的 shell 环境为底，process.ts 再并）
    const project = await d.env?.();
    const line = d.compactAt?.();
    this.compactAt = line;
    await loadAcp();
    const link = await AgentLink.open(
      d.launch(
        agentCommand(agent, { project, line, noNative: bridge !== undefined }),
        d.cwd(),
      ),
      {
        update: (p) => this.onUpdate(p),
        permission: (p, signal) => this.onPermission(p, signal),
        elicit: (p, signal) => this.onElicit(p, signal),
        exit: (detail) => this.onExit(opened, detail),
      },
      d.version,
    );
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
      if (s.acpId && s.acpId !== this.blank) {
        this.replaying = true;
        config = await link
          .reopen(s.acpId, d.cwd(), servers, setup)
          .catch(() => undefined);
        this.replaying = false;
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
        this.blank = got.sessionId;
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
      this.closing = true;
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
   * before：附在这句话前面、主人看不到的（撤回的附言、开场带入）；还在问插件的交 Promise 进来，等的时候这一轮已经算在跑。
   * attach：附件按这家报的能力转成内容块（adr-033 §5），握完手才知道能力，所以交一个函数进来
   */
  async prompt(
    text: string,
    attach?: (caps: PromptCaps) => { blocks: ContentBlock[]; tail: string },
    before: string | Promise<string> = "",
  ): Promise<void> {
    const d = this.d;
    this.running = true;
    this.ended = false;
    this.stopAsked = false;
    this.exited = false;
    this.closing = false;
    clearTimeout(this.idle);
    let stop = "error";
    try {
      if (typeof before === "string") this.notes += before;
      else {
        this.holding = true;
        if (this.link) this.report();
        this.notes += await before;
        // 等的时候归档、删除了：不再起进程
        if (this.closing) throw new Error("closed while waiting");
      }
      const link = await this.fresh();
      this.report();
      const asked = isCompact(text);
      if (!this.stopAsked && (asked || this.overLine()))
        stop = await this.compact(link, asked);
      // 进程还在起、正在压缩的时候主人就点了停止：这里接住，不把这句话发出去
      if (this.stopAsked) stop = "cancelled";
      if (stop !== "cancelled") {
        const extra = attach?.(link.hello);
        const said = `${asked ? "" : text}${extra?.tail ?? ""}`;
        // 只是压缩的话已经做完了；带着附件的，附件接着发过去
        const sent =
          !asked || said || extra?.blocks.length
            ? this.send(link, said, extra?.blocks)
            : undefined;
        this.release(link);
        if (sent) stop = await sent;
      }
      // 并进来的话（adr-036 §4.4）：agy 收到一轮中途的话时上一轮先以正常结束收场，再接着干；等它们都回来才算这一轮结束
      while (this.merged.length > 0) {
        const next = this.merged.shift();
        if (next) stop = await next;
      }
    } catch (err) {
      // 主人那边关的（归档、删除）：这一轮算停下，不记成出错
      if (this.closing) stop = "cancelled";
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
      this.holding = false;
      this.held = [];
      if (!this.ended) d.record({ t: Date.now(), type: "turnEnd", stop }, true);
      this.report();
      this.armIdle();
      d.turnEnd?.(stop);
    }
  }

  /** 发主人的话：没处放的系统提示词、要附的几句拼在前面，只拼一次 */
  private send(
    link: AgentLink,
    said: string,
    blocks?: ContentBlock[],
  ): Promise<string> {
    const head = `${this.preface === undefined ? "" : `${this.preface}\n\n`}${this.notes}`;
    this.preface = undefined;
    this.notes = "";
    this.blank = undefined;
    return link.prompt(this.acpId, `${head}${said}`, blocks);
  }

  /** 压缩完、主人那句也发出去了：把压缩途中来的插话送进去 */
  private release(link: AgentLink): void {
    this.holding = false;
    for (const text of this.held.splice(0)) this.merge(link, text);
  }

  private merge(link: AgentLink, text: string): void {
    this.merged.push(link.prompt(this.acpId, text).catch(() => "error"));
  }

  /** 连上，并且进程带的是现在的压缩线：起进程的途中也可能改，起好了再比一次 */
  private async fresh(): Promise<AgentLink> {
    for (;;) {
      this.refresh();
      const link = await this.ensure();
      if (this.stopAsked || !this.stale) return link;
    }
  }

  /** 压缩线改过、而这家只在起进程时读它 */
  private get stale(): boolean {
    return (
      this.link !== undefined &&
      this.agent.compactEnv !== undefined &&
      this.compactAt !== this.d.compactAt?.()
    );
  }

  /** 带着旧压缩线的进程放掉，马上会重新接上同一个会话 */
  private refresh(): void {
    if (!this.stale) return;
    const old = this.link;
    this.link = undefined;
    old?.close();
  }

  /** 自己不会按主人的线压缩的那家（没有 compactEnv）：该不该先替主人压一次 */
  private overLine(): boolean {
    return (
      !this.agent.compactEnv &&
      this.gate.due(this.d.stored().usage?.used, this.d.compactAt?.())
    );
  }

  /**
   * 让 agent 压缩上下文；这家自己不出卡的补一张。
   * 替主人压的（asked 为假）报了错、进程还在：卡片标失败，主人那句照发，不能因为压不动就说不了话
   */
  private async compact(link: AgentLink, asked: boolean): Promise<string> {
    const card = this.agent.compactSilent
      ? compactCard((tool) =>
          this.d.record({ t: Date.now(), type: "tool", tool }),
        )
      : undefined;
    this.holding = true;
    this.blank = undefined;
    card?.("in_progress");
    let stop = "error";
    try {
      stop = await link.prompt(this.acpId, COMPACT);
    } catch (err) {
      if (asked || this.link !== link) {
        card?.("failed");
        throw err;
      }
    }
    card?.(stop === "end_turn" ? "completed" : "failed");
    // 被停下的不算压过：下一句再压
    if (stop !== "cancelled" && !this.stopAsked)
      this.gate.done(this.d.compactAt?.());
    return stop;
  }

  /** 一轮进行中插话（这家有专门的方法才行，adr-026 §2.5）；没有一轮在跑回 idle，由调用方走正常的一轮 */
  async steer(text: string): Promise<SteerOutcome> {
    if (!this.link || !this.running) return "idle";
    const method = this.agent.steerMethod;
    if (method) return this.link.steer(this.acpId, text, method);
    // 没有插话的方法、但忙时再发一轮话会并进当前轮的（agy，adr-026 §2.5）：直接再发一轮
    if (this.agent.whenBusy === "merge") {
      if (this.holding) this.held.push(text);
      else this.merge(this.link, text);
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
    if (!this.closing)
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
    if (meta.usage) this.gate.used(meta.usage.used, this.d.compactAt?.());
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
