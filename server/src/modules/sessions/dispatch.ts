import { randomUUID } from "node:crypto";
import { answerOf, jobOf } from "../../chat/dispatch/answer.ts";
import { type Notice, Outbox } from "../../chat/dispatch/outbox.ts";
import {
  lastReply,
  nativeAgentNotice,
  noticeEnvelope,
  rules,
  taskEnvelope,
} from "../../chat/dispatch/text.ts";
import {
  isKernelTool,
  type KernelTool,
  kernelTools,
  SEND_MODES,
  type SendMode,
  T,
} from "../../chat/dispatch/tools.ts";
import {
  activeIn,
  childrenOf,
  depthOf,
  rootOf,
} from "../../chat/dispatch/tree.ts";
import type { StoredSession } from "../../chat/store.ts";
import type { AskContent } from "../../contract/chat/events.ts";
import { isRec } from "../../contract/chat/shape.ts";
import type { AgentId } from "../../contract/chat/views.ts";
import type { JsonFile } from "../../store/json-file.ts";
import type { Settled } from "../owner/service.ts";
import type { RoleService } from "../roles/service.ts";
import { archiveTree } from "./dispatch-archive.ts";
import { type Reply, roleTool } from "./dispatch-roles.ts";
import type { SessionService } from "./service.ts";

/**
 * 派子 agent（adr-026）：一个 agent 经网关的工具启动另一个 agent 的对话当下级，可以多层。
 * - 下级就是一个带「上级」的普通对话；
 * - 下级交活、要权限、要回答，都变成一条给上级的通知：上级在等就立刻返回，空闲就发一轮话叫醒，正忙就等它这一轮结束；
 * - 下级的权限请求和提问不找主人，由上级用工具答；
 * - 通知先落盘（Outbox），投出去才删。
 * 会话服务不认识这里：这里装好后把自己填进它的 hooks。
 */

export interface DispatchDeps {
  sessions: SessionService;
  /** 角色和调用记录：派活必须带角色代码，每次调用记一行（§3.9） */
  roles: RoleService;
  file: JsonFile;
  /** 留给某家 agent 写文件的目录（拦自带子 agent 的钩子之类）；不给就少一道硬拦 */
  agentDir?(agent: AgentId): string | undefined;
  /** 通知攒多久再叫醒上级：前后脚到的并成一轮 */
  wakeMs?: number;
  /** 最多几层（主对话是第 0 层）；到顶的那一层拿不到派遣工具 */
  maxDepth?: number;
  /** 一棵树里同时在干活的下级最多几个 */
  maxActive?: number;
  /** 归档时等上级补评分最多等多久 */
  rateMs?: number;
  /**
   * 主对话一轮结束、没有要发给它的话、名下没有在干的下级：目标那一层接着看要不要续跑（§3.14）。
   * stop 是这一轮怎么结束的
   */
  idle?(id: string, stop: string): void;
}

const WAKE_MS = 1500;
const MAX_DEPTH = 3;
const MAX_ACTIVE = 8;
const RATE_MS = 120_000;
const WAIT_DEFAULT_S = 45;
const WAIT_MAX_S = 90;

interface Pending {
  child: string;
  ask: AskContent;
  resolve(s: Settled): void;
}
const text = (v: unknown) => (typeof v === "string" ? v : undefined);

export class DispatchService {
  private readonly d: DispatchDeps;
  private readonly outbox: Outbox;
  /** 上级正挂在「等待」工具里 */
  private readonly waiters = new Map<string, (n: Notice[]) => void>();
  /** 下级挂着等上级答的请求 */
  private readonly asks = new Map<string, Pending>();
  /** 等这个对话这一轮结束再发给它的话（上级排队的、打断后的新方向） */
  private readonly queued = new Map<
    string,
    { text: string; from?: string }[]
  >();
  /** 这一轮已经因为用了自带子 agent 被停过：同一轮里再认出来不重复停 */
  private readonly guarded = new Set<string>();
  private readonly waking = new Map<string, NodeJS.Timeout>();
  /** 发了一轮话、在等这一轮结束的（归档前的补评分） */
  private readonly asked = new Map<string, () => void>();

  constructor(deps: DispatchDeps) {
    this.d = deps;
    this.outbox = new Outbox(deps.file);
    deps.sessions.hooks = {
      turnEnd: (id, stop) => this.onTurnEnd(id, stop),
      route: (id, ask, signal) => this.route(id, ask, signal),
      settle: (id, state) => this.settle(id, state),
      nativeAgent: (id) => this.onNativeAgent(id),
      archiving: (id) =>
        archiveTree(id, {
          sessions: this.d.sessions,
          roles: this.d.roles,
          stop: (child) => this.stopTree(child),
          ask: (who, words) => this.askOnce(who, words),
          waitMs: this.d.rateMs ?? RATE_MS,
        }),
    };
    this.recover();
  }

  /** 给会话服务的：每次给一个对话开进程时要追加的系统提示词和留给这家 agent 的目录 */
  bridge(s: StoredSession): { systemPrompt: string; agentDir?: string } {
    const systemPrompt = rules({
      mark: markOf(s),
      canDelegate: this.canDelegate(s.id),
      ...(s.parent ? { helper: this.helperOf(s) } : {}),
    });
    const agentDir = this.d.agentDir?.(s.agent);
    return agentDir ? { systemPrompt, agentDir } : { systemPrompt };
  }

  /** 子对话的角色写进系统提示词：名字加角色介绍（角色后来被删了就只剩代码） */
  private helperOf(s: StoredSession): { role?: string } {
    if (!s.role) return {};
    const role = this.d.roles.get(s.role);
    return { role: role ? `${role.name}. ${role.intro}`.trim() : s.role };
  }

  /** 给网关的：这个对话拿得到的派活工具 */
  tools(session: string): KernelTool[] {
    return kernelTools(this.canDelegate(session));
  }

  /** 给网关的：调一个派活工具；不是派活的工具回 undefined */
  call(
    session: string,
    name: string,
    args: unknown,
  ): Promise<{ text: string; isError: boolean }> | undefined {
    if (!isKernelTool(name)) return undefined;
    const a = isRec(args) ? args : {};
    return this.run(session, name, a)
      .catch(
        (err): Reply => ({
          error: err instanceof Error ? err.message : String(err),
        }),
      )
      .then((r) =>
        "ok" in r
          ? { text: JSON.stringify(r.ok), isError: false }
          : { text: r.error, isError: true },
      );
  }

  private async run(
    me: string,
    name: string,
    a: Record<string, unknown>,
  ): Promise<Reply> {
    const role = roleTool(this.d.roles, me, name, a);
    if (role) return role;
    switch (name) {
      case T.list:
        return {
          ok: {
            agents: (await this.d.sessions.listAgents())
              .filter((x) => x.installed)
              .map((x) => ({ agent: x.id, name: x.name })),
          },
        };
      case T.start:
        return this.start(me, a);
      case T.wait:
        return { ok: await this.wait(me, a.timeout_s) };
      case T.peek: {
        const c = this.childOf(me, a.id);
        if (!c) return { error: "No such helper of yours." };
        return { ok: this.look(c) };
      }
      case T.send:
        return this.sendTo(me, a);
      case T.answer:
        return this.answer(me, a);
      case T.stop: {
        const c = this.childOf(me, a.id);
        if (!c) return { error: "No such helper of yours." };
        this.stopTree(c.id);
        return { ok: { stopped: c.id } };
      }
    }
    return { error: `Unknown tool ${name}.` };
  }

  // —— 工具 ——

  private async start(me: string, a: Record<string, unknown>): Promise<Reply> {
    const lead = this.d.sessions.raw(me);
    if (!lead) return { error: "Your session is gone." };
    const task = text(a.task)?.trim();
    const role = this.d.roles.get(text(a.role) ?? "");
    if (!role) {
      const codes = this.d.roles.view().roles.map((r) => r.code);
      return {
        error: `role must be the code of an existing role (${codes.join(", ") || "none yet"}). See agents__roles, or create one for this task with agents__role_new.`,
      };
    }
    if (!task) return { error: "task is required." };
    if (!this.canDelegate(me))
      return { error: "You are at the deepest level and cannot delegate." };
    const root = rootOf(this.d.sessions, me);
    if (activeIn(this.d.sessions, root) >= (this.d.maxActive ?? MAX_ACTIVE))
      return {
        error:
          "Too many helpers are working in this task tree. Wait for some to finish before starting more.",
      };
    const meta = await this.d.sessions.create(lead.projectId, role.agent, {
      parent: me,
      role: role.code,
      chosen: role.chosen,
    });
    const child = this.d.sessions.raw(meta.id);
    if (!child) return { error: "Could not start the helper." };
    this.d.roles.began({
      id: child.id,
      role: role.code,
      agent: role.agent,
      chosen: role.chosen,
      parent: me,
    });
    this.d.sessions.send(child.id, taskEnvelope(markOf(child), me, task), {
      from: me,
    });
    return {
      ok: {
        id: child.id,
        state: "working",
        note: "It works in the background. You will be notified when it finishes or needs a decision; do not poll and do not redo its work.",
      },
    };
  }

  private wait(me: string, timeout: unknown): Promise<Record<string, unknown>> {
    const have = this.take(me);
    if (have.length > 0) return Promise.resolve({ events: have.map(event) });
    const s =
      typeof timeout === "number" && timeout > 0
        ? Math.min(timeout, WAIT_MAX_S)
        : WAIT_DEFAULT_S;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiters.delete(me);
        resolve({
          events: [],
          note: "Nothing yet. You may end your turn; you will be notified.",
        });
      }, s * 1000);
      timer.unref?.();
      this.waiters.set(me, (ns) => {
        clearTimeout(timer);
        resolve({ events: ns.map(event) });
      });
    });
  }

  private look(c: StoredSession): Record<string, unknown> {
    const detail = this.d.sessions.get(c.id);
    return {
      id: c.id,
      agent: c.agent,
      role: c.role,
      job: c.job,
      status: detail.meta.status,
      latest: lastReply(detail.events).slice(-2000),
      usage: c.usage,
      helpers: this.children(c.id).map((x) => ({ id: x.id, job: x.job })),
    };
  }

  private async sendTo(me: string, a: Record<string, unknown>): Promise<Reply> {
    const c = this.childOf(me, a.id);
    const message = text(a.message)?.trim();
    if (!c) return { error: "No such helper of yours." };
    if (!message) return { error: "message is required." };
    const mode: SendMode = SEND_MODES.find((m) => m === a.mode) ?? "queue";
    const wrapped = taskEnvelope(markOf(c), me, message);
    if (c.job !== "working") this.d.sessions.mark(c.id, { job: "working" });
    if (!this.d.sessions.busy(c.id)) {
      this.d.sessions.send(c.id, wrapped, { from: me });
      return { ok: { delivery: "started now" } };
    }
    if (mode === "steer") {
      const got = await this.d.sessions.steer(c.id, wrapped);
      if (got === "injected")
        return { ok: { delivery: "injected into its current turn" } };
    }
    if (mode === "interrupt") {
      // 打断：挂着的请求撤掉，新方向排在最前面（有话排着，这一轮的收尾就不算交活）
      this.settle(c.id, "cancelled");
      this.queue(c.id, { text: wrapped, from: me }, true);
      await this.d.sessions.cancel(c.id);
      return { ok: { delivery: "interrupted; continuing with your message" } };
    }
    this.queue(c.id, { text: wrapped, from: me });
    return {
      ok: {
        delivery:
          mode === "steer"
            ? "this agent cannot be steered; queued until its current turn ends"
            : "queued until its current turn ends",
      },
    };
  }

  private answer(me: string, a: Record<string, unknown>): Reply {
    const id = text(a.request_id) ?? "";
    const p = this.asks.get(id);
    if (!p || this.d.sessions.raw(p.child)?.parent !== me)
      return {
        error:
          "No such pending request: it was already answered, withdrawn, or the helper stopped.",
      };
    const answer = answerOf(p.ask, a.decision);
    if (!answer) return { error: "decision is required." };
    this.asks.delete(id);
    p.resolve({ state: "answered", answer });
    return { ok: { answered: id } };
  }

  // —— 会话那一层来的 ——

  private onTurnEnd(id: string, stop: string): void {
    const s = this.d.sessions.raw(id);
    if (!s) return;
    this.guarded.delete(id);
    // 归档前那一轮补评分结束了：交回去接着归档，不做别的
    const asked = this.asked.get(id);
    if (asked) {
      this.asked.delete(id);
      asked();
      return;
    }
    // 等着发给它的话（上级排队的、打断后的新方向）：有就接着发，这一轮的结束不算交活
    const next = this.queued.get(id)?.shift();
    if (next) {
      try {
        this.d.sessions.send(id, next.text, {
          ...(next.from === undefined ? {} : { from: next.from }),
        });
      } catch {
        // 没发出去（正好又忙了）：放回去，它下一轮结束再发
        this.queue(id, next, true);
      }
      return;
    }
    // 它自己的下级来的通知还没投：叫醒它
    if (this.outbox.pending(id).length > 0) {
      this.wake(id);
      return;
    }
    // 名下还有下级没交活：这一轮结束不算交活（主对话也不算空下来），等下级的通知把它叫醒
    if (this.children(id).some((c) => c.job === "working")) return;
    if (!s.parent) {
      this.d.idle?.(id, stop);
      return;
    }
    if (s.job !== "working") return;
    const job = jobOf(stop);
    this.d.sessions.mark(id, { job });
    this.d.roles.ended(id, job, s.usage?.used);
    this.post({
      to: s.parent,
      from: id,
      kind: "finished",
      body: {
        result: job,
        ...(s.role ? { role: s.role } : {}),
        report: lastReply(this.d.sessions.get(id).events),
      },
    });
  }

  /** 下级的权限请求、提问：有上级就交给上级，回那个答复；没有上级照旧找主人 */
  private route(
    id: string,
    ask: AskContent,
    signal: AbortSignal,
  ): Promise<Settled> | undefined {
    const s = this.d.sessions.raw(id);
    if (!s?.parent || !this.d.sessions.raw(s.parent)) return undefined;
    const request = randomUUID().slice(0, 8);
    const settled = new Promise<Settled>((resolve) => {
      this.asks.set(request, { child: id, ask, resolve });
    });
    signal.addEventListener(
      "abort",
      () => {
        const p = this.asks.get(request);
        this.asks.delete(request);
        p?.resolve({ state: "cancelled" });
      },
      { once: true },
    );
    this.post({
      to: s.parent,
      from: id,
      kind: ask.kind === "permission" ? "needs_decision" : "needs_answer",
      body:
        ask.kind === "permission"
          ? {
              request_id: request,
              action: ask.title,
              ...(ask.input === undefined ? {} : { input: ask.input }),
              choices: ["allow", "deny"],
            }
          : { request_id: request, question: ask.message, form: ask.schema },
    });
    return settled;
  }

  /** 这个对话名下挂着等上级答的请求一并作废 */
  private settle(id: string, state: "expired" | "cancelled"): void {
    for (const [request, p] of this.asks)
      if (p.child === id) {
        this.asks.delete(request);
        p.resolve({ state });
      }
  }

  /** 发一轮话并等它结束（或到点）；正忙、发不出去就不等 */
  private askOnce(id: string, words: string): Promise<void> {
    if (this.d.sessions.busy(id)) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.asked.delete(id);
        resolve();
      }, this.d.rateMs ?? RATE_MS);
      timer.unref?.();
      this.asked.set(id, () => {
        clearTimeout(timer);
        resolve();
      });
      try {
        this.d.sessions.send(id, words, {});
      } catch {
        this.asked.delete(id);
        clearTimeout(timer);
        resolve();
      }
    });
  }

  /** 硬开关漏了：停下这一轮，让它改走我们的工具 */
  private onNativeAgent(id: string): void {
    const s = this.d.sessions.raw(id);
    if (!s || this.guarded.has(id)) return;
    this.guarded.add(id);
    this.queue(id, { text: nativeAgentNotice(markOf(s)) }, true);
    void this.d.sessions.cancel(id);
  }

  // —— 通知 ——

  private post(n: Omit<Notice, "id" | "at">): void {
    if (!this.d.sessions.raw(n.to)) return;
    this.outbox.add(n);
    const waiter = this.waiters.get(n.to);
    if (waiter) {
      this.waiters.delete(n.to);
      waiter(this.take(n.to));
      return;
    }
    // 正忙的不打扰：它这一轮结束时 onTurnEnd 会来叫醒
    if (!this.d.sessions.busy(n.to)) this.wake(n.to);
  }

  private take(to: string): Notice[] {
    const ns = this.outbox.pending(to);
    this.outbox.done(ns.map((n) => n.id));
    return ns;
  }

  /** 攒一小会儿再发一轮话叫醒：前后脚到的并成一轮。发成功才从盘上删 */
  private wake(to: string): void {
    if (this.waking.has(to)) return;
    const timer = setTimeout(() => {
      this.waking.delete(to);
      const s = this.d.sessions.raw(to);
      if (!s) {
        this.outbox.drop((n) => n.to === to);
        return;
      }
      const ns = this.outbox.pending(to);
      if (ns.length === 0 || this.d.sessions.busy(to)) return;
      const from = ns.every((n) => n.from === ns[0]?.from)
        ? ns[0]?.from
        : undefined;
      try {
        this.d.sessions.send(to, noticeEnvelope(markOf(s), ns), {
          ...(from === undefined ? {} : { from }),
        });
        this.outbox.done(ns.map((n) => n.id));
      } catch {
        // 没发出去（正好又忙了）：留在盘上，它这一轮结束再来
      }
    }, this.d.wakeMs ?? WAKE_MS);
    timer.unref?.();
    this.waking.set(to, timer);
  }

  private queue(
    id: string,
    item: { text: string; from?: string },
    first = false,
  ): void {
    const q = this.queued.get(id) ?? [];
    if (first) q.unshift(item);
    else q.push(item);
    this.queued.set(id, q);
  }

  // —— 树 ——

  private children(id: string): StoredSession[] {
    return childrenOf(this.d.sessions, id);
  }

  private childOf(me: string, id: unknown): StoredSession | undefined {
    const c = typeof id === "string" ? this.d.sessions.raw(id) : undefined;
    return c?.parent === me ? c : undefined;
  }

  private canDelegate(id: string): boolean {
    return depthOf(this.d.sessions, id) < (this.d.maxDepth ?? MAX_DEPTH);
  }

  /** 停掉一个下级和它名下的全部：先标成被停（它们的收尾不再往上报），再取消 */
  private stopTree(id: string): void {
    for (const c of this.children(id)) this.stopTree(c.id);
    const s = this.d.sessions.raw(id);
    if (!s) return;
    if (s.job === "working") {
      this.d.sessions.mark(id, { job: "stopped" });
      this.d.roles.ended(id, "stopped", s.usage?.used);
    }
    this.queued.delete(id);
    this.settle(id, "cancelled");
    this.outbox.drop((n) => n.from === id || n.to === id);
    void this.d.sessions.cancel(id);
  }

  /**
   * app 重启后：进程都没了。还标着在干活的下级，它那一轮已经断了：记成出错并告诉上级；
   * 等上级答的请求答不回去了，丢掉。没投出去的「交活」通知留着，等上级下次结束一轮时投
   */
  private recover(): void {
    this.outbox.drop((n) => n.kind !== "finished");
    for (const s of this.d.sessions.all()) {
      if (!s.parent || s.job !== "working") continue;
      this.d.sessions.mark(s.id, { job: "failed" });
      this.d.roles.ended(s.id, "failed", s.usage?.used);
      if (this.d.sessions.raw(s.parent))
        this.outbox.add({
          to: s.parent,
          from: s.id,
          kind: "finished",
          body: {
            result: "failed",
            report: "Interrupted: Deskmate was restarted while it was working.",
          },
        });
    }
  }
}

const markOf = (s: StoredSession) => s.mark ?? s.id.slice(0, 8);

/** 给上级看的一条事件 */
const event = (n: Notice) => ({ from: n.from, type: n.kind, ...n.body });
