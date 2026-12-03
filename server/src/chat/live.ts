import type {
  AskAnswer,
  AskContent,
  ChatEvent,
} from "../contract/chat/events.ts";
import type { ConfigOption, SessionStatus } from "../contract/chat/views.ts";
import type { OwnerService, Settled } from "../modules/owner/service.ts";
import { AGENTS, AgentLink, type Launch } from "./agent.ts";
import {
  formAsk,
  type MetaPatch,
  normalizeUpdate,
  permissionAsk,
  toolPatch,
} from "./normalize.ts";
import type { StoredSession } from "./store.ts";

/**
 * 一个对话正连着的 agent 进程（adr-017 §3、§5、§7）：起进程、握手、新建或接上会话、跑一轮、
 * 把权限请求和提问表单变成主人请求、闲着太久就关掉。进程退了，名下没答的请求一律失效。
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
  status(status: SessionStatus, error?: string): void;
  /** 这个对话的 MCP 挂载（ACP mcpServers 的写法），按 agent 支不支持 http 挑 */
  mcpServers(http: boolean): unknown[];
  cwd(): string;
  idleMs: number;
}

const isRec = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export class LiveSession {
  private readonly deps: LiveDeps;
  private link: AgentLink | undefined;
  private opening: Promise<AgentLink> | undefined;
  private running = false;
  /** load 回放期间的消息不记（记录我们自己存着） */
  private replaying = false;
  /** 自己关的：退出时不当成出错 */
  private closing = false;
  private waiting = 0;
  private idle: NodeJS.Timeout | undefined;

  constructor(deps: LiveDeps) {
    this.deps = deps;
  }

  get busy(): boolean {
    return this.running;
  }

  get hello(): AgentLink["hello"] | undefined {
    return this.link?.hello;
  }

  /** 连上（已经连着就直接回）：起进程、握手、新建或接上会话、重设主人选过的配置项 */
  ensure(): Promise<AgentLink> {
    if (this.link) return Promise.resolve(this.link);
    this.opening ??= this.open().finally(() => {
      this.opening = undefined;
    });
    return this.opening;
  }

  private async open(): Promise<AgentLink> {
    const d = this.deps;
    const s = d.stored();
    this.closing = false;
    d.status("starting");
    let opened: AgentLink | undefined;
    const link = await AgentLink.open(
      d.launch(AGENTS[s.agent], d.cwd()),
      {
        update: (p) => this.onUpdate(p),
        permission: (p, signal) => this.onPermission(p, signal),
        elicit: (p, signal) => this.onElicit(p, signal),
        exit: (detail) => this.onExit(opened, detail),
      },
      d.version,
    );
    opened = link;
    try {
      const servers = d.mcpServers(link.hello.http);
      let config: ConfigOption[] | undefined;
      if (s.acpId) {
        this.replaying = true;
        try {
          config = await link.reopen(s.acpId, d.cwd(), servers);
          d.meta({ config });
        } catch {
          config = undefined;
        } finally {
          this.replaying = false;
        }
      }
      if (!config) {
        // agent 那边接不上旧会话（不支持、或那个会话没了）：开个新的，告诉主人之前的上下文它不记得了
        if (s.acpId)
          d.record({
            t: Date.now(),
            type: "error",
            key: "err.chat.contextLost",
          });
        const got = await link.newSession(d.cwd(), servers);
        config = got.config;
        d.meta({ acpId: got.sessionId, config });
      }
      const acpId = d.stored().acpId ?? "";
      // resume / load 之后配置回到默认值（adr-002）：主人选过的重新设一遍
      for (const [id, value] of Object.entries(d.stored().chosen)) {
        const now: ConfigOption | undefined = config?.find((c) => c.id === id);
        if (!now || now.value === value) continue;
        if (!now.choices.some((c) => c.value === value)) continue;
        const next: ConfigOption[] | undefined = await link
          .setConfig(acpId, id, value)
          .catch(() => undefined);
        if (next) {
          config = next;
          d.meta({ config });
        }
      }
    } catch (err) {
      this.closing = true;
      link.close();
      throw err;
    }
    this.link = link;
    d.status(this.running ? "running" : "ready");
    this.armIdle();
    return link;
  }

  /** 跑一轮：调用方已经记了用户的话和 turnStart */
  async prompt(text: string): Promise<void> {
    const d = this.deps;
    this.running = true;
    clearTimeout(this.idle);
    let stop = "error";
    try {
      const link = await this.ensure();
      d.status("running");
      stop = await link.prompt(d.stored().acpId ?? "", text);
    } catch (err) {
      d.record({
        t: Date.now(),
        type: "error",
        key: "err.chat.agentFailed",
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      this.running = false;
      d.record({ t: Date.now(), type: "turnEnd", stop }, true);
      d.status(this.link ? "ready" : "idle");
      this.armIdle();
    }
  }

  /** 停下这一轮：没答的卡片回「取消」，再通知 agent */
  async cancel(): Promise<void> {
    if (!this.running) return;
    const s = this.deps.stored();
    this.deps.owner.settleSession(s.id, "cancelled");
    await this.link?.cancel(s.acpId ?? "").catch(() => undefined);
  }

  async setConfig(id: string, value: string): Promise<void> {
    const link = this.link;
    if (!link) return;
    const next = await link.setConfig(
      this.deps.stored().acpId ?? "",
      id,
      value,
    );
    if (next) this.deps.meta({ config: next });
  }

  close(): void {
    clearTimeout(this.idle);
    this.closing = true;
    this.link?.close();
    this.link = undefined;
    this.deps.owner.settleSession(this.deps.stored().id, "expired");
  }

  private armIdle(): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      if (this.running || this.waiting > 0) return;
      this.close();
      this.deps.status("idle");
    }, this.deps.idleMs);
    this.idle.unref?.();
  }

  private onExit(link: AgentLink | undefined, detail: string): void {
    // 握手、接会话途中退出的：open() 自己会抛错
    if (!link || this.link !== link) return;
    this.link = undefined;
    this.deps.owner.settleSession(this.deps.stored().id, "expired");
    if (this.closing) return;
    this.deps.record(
      { t: Date.now(), type: "error", key: "err.chat.agentExited", detail },
      true,
    );
    if (!this.running) this.deps.status("idle");
  }

  private onUpdate(params: unknown): void {
    if (this.replaying || !isRec(params)) return;
    const { events, meta } = normalizeUpdate(params.update, Date.now());
    for (const e of events) this.deps.record(e);
    if (Object.keys(meta).length > 0) this.deps.meta(meta);
  }

  /** 开一张卡等主人：期间状态是 waiting，agent 撤回请求（signal）就判成取消 */
  private async ask(ask: AskContent, signal: AbortSignal): Promise<Settled> {
    const d = this.deps;
    const { id, settled } = d.owner.open(d.stored().id, ask);
    d.record({ t: Date.now(), type: "ask", id, ask }, true);
    this.waiting += 1;
    d.status("waiting");
    const onAbort = () => d.owner.close(id, "cancelled");
    signal.addEventListener("abort", onAbort, { once: true });
    const got = await settled;
    signal.removeEventListener("abort", onAbort);
    this.waiting -= 1;
    const answer: AskAnswer | undefined =
      got.state === "answered" ? got.answer : undefined;
    d.record(
      answer
        ? { t: Date.now(), type: "answer", id, state: got.state, answer }
        : { t: Date.now(), type: "answer", id, state: got.state },
      true,
    );
    if (this.waiting === 0 && this.running && this.link) d.status("running");
    return got;
  }

  private async onPermission(params: unknown, signal: AbortSignal) {
    const cancelled = { outcome: { outcome: "cancelled" } };
    const ask = permissionAsk(params);
    if (!ask) return cancelled;
    // 先把这次工具调用记成一张卡（有的 agent 先问后发 tool_call）
    if (isRec(params) && isRec(params.toolCall)) {
      const tool = toolPatch(params.toolCall);
      if (tool) this.deps.record({ t: Date.now(), type: "tool", tool });
    }
    const got = await this.ask(ask, signal);
    return got.state === "answered" && got.answer.kind === "permission"
      ? { outcome: { outcome: "selected", optionId: got.answer.optionId } }
      : cancelled;
  }

  private async onElicit(params: unknown, signal: AbortSignal) {
    const ask = formAsk(params);
    if (!ask) return { action: "decline" };
    const got = await this.ask(ask, signal);
    if (got.state !== "answered" || got.answer.kind !== "form")
      return { action: "cancel" };
    return got.answer.content && got.answer.action === "accept"
      ? { action: "accept", content: got.answer.content }
      : { action: got.answer.action };
  }
}
