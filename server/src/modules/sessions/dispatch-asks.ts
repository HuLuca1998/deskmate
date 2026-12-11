import { randomUUID } from "node:crypto";
import { answerOf } from "../../chat/dispatch/answer.ts";
import type { AskContent } from "../../contract/chat/events.ts";
import { LIMITS } from "../../contract/chat/events.ts";
import type { Settled } from "../owner/service.ts";
import type { Courier } from "./dispatch-courier.ts";
import { type Vouching, vouched } from "./dispatch-guard.ts";
import type { Reply } from "./dispatch-roles.ts";
import type { SessionService } from "./service.ts";

/**
 * 下级挂着等上级答的请求（adr-026 §3.5）：权限、提问不找主人，变成给上级的一条通知，上级用答复工具回。
 * 上级看到了不答（被叫醒的一轮结束了，请求还挂着）：提醒；提醒几次还不答就升一级，交给上级的上级，
 * 到主对话还不答才开卡片找主人（§3.15「叫醒了什么都没做」）。
 */

interface Pending extends Vouching {
  resolve(s: Settled): void;
  /** 现在该谁答：一开始是直接上级，升级后是更上面的 */
  to: string;
  /** 现在这一位看到了没答的次数 */
  ignored: number;
  /** 已经开卡片找主人了 */
  owner?: AbortController;
}

export const GONE =
  "No such pending request: it was already answered, withdrawn, or the helper stopped.";
const NUDGES = 2;

export class Asks {
  private readonly d: {
    sessions: SessionService;
    mail: Courier;
    confirmMs?: number;
    /** 提醒几次还不答就升一级 */
    nudges?: number;
  };
  private readonly asks = new Map<string, Pending>();

  constructor(d: Asks["d"]) {
    this.d = d;
  }

  /** 下级的权限请求、提问：交给上级，回那个答复 */
  route(id: string, ask: AskContent, signal: AbortSignal): Promise<Settled> {
    const to = this.d.sessions.raw(id)?.parent ?? "";
    const request = randomUUID().slice(0, 8);
    const settled = new Promise<Settled>((resolve) => {
      this.asks.set(request, { child: id, ask, resolve, to, ignored: 0 });
    });
    signal.addEventListener(
      "abort",
      () => this.drop(request, { state: "cancelled" }),
      { once: true },
    );
    this.notify(request);
    return settled;
  }

  async answer(me: string, a: Record<string, unknown>): Promise<Reply> {
    const id = typeof a.request_id === "string" ? a.request_id : "";
    const p = this.asks.get(id);
    if (!p || p.to !== me || !this.d.sessions.raw(p.child))
      return { error: GONE };
    const answer = answerOf(p.ask, a.decision);
    if (!answer) return { error: "decision is required." };
    // 放行超出答的这一位自己那一档的，先过主人（§3.5）
    const got = await vouched(this.d.sessions, me, p, answer, this.d.confirmMs);
    if (this.asks.get(id) !== p) return { error: GONE };
    if ("error" in got) return { error: got.error };
    this.drop(id, { state: "answered", answer: got.answer });
    return {
      ok: got.overruled
        ? { answered: id, decision: "deny", note: "The owner declined it." }
        : { answered: id },
    };
  }

  /** 这个对话名下挂着的请求一并作废 */
  settle(child: string, state: "expired" | "cancelled"): void {
    for (const [request, p] of this.asks)
      if (p.child === child) this.drop(request, { state });
  }

  /**
   * me 这一轮结束了，通知都投过了，还有该它答的请求挂着：提醒它（回 true，这一轮的结束不算数，它会被叫醒）；
   * 提醒够了次数就升一级。正在等主人确认放行的不算没答
   */
  overdue(me: string): boolean {
    let nudged = false;
    for (const [request, p] of this.asks) {
      if (p.to !== me || p.checking || p.owner) continue;
      p.ignored += 1;
      if (p.ignored > (this.d.nudges ?? NUDGES)) this.escalate(request, p);
      else {
        this.notify(request);
        nudged = true;
      }
    }
    return nudged;
  }

  private escalate(request: string, p: Pending): void {
    const up = this.d.sessions.raw(p.to)?.parent;
    if (up && this.d.sessions.raw(up)) {
      p.to = up;
      p.ignored = 0;
      this.notify(request);
      return;
    }
    // 到主对话了还不答：开卡片找主人，写明是替哪个下级要的
    const owner = new AbortController();
    p.owner = owner;
    const child = this.d.sessions.raw(p.child);
    const who = `[helper ${child?.role ?? child?.agent ?? p.child}] `;
    const ask: AskContent =
      p.ask.kind === "permission"
        ? { ...p.ask, title: `${who}${p.ask.title}`.slice(0, LIMITS.title) }
        : { ...p.ask, message: `${who}${p.ask.message}`.slice(0, 10_000) };
    const { toolId: _, ...card } = ask;
    const asked = this.d.sessions.askIn(p.to, card, owner.signal);
    if (!asked) p.owner = undefined;
    void asked?.then((got) => {
      if (this.asks.get(request) !== p) return;
      if (got.state === "answered") this.drop(request, got);
      else p.owner = undefined;
    });
  }

  private notify(request: string): void {
    const p = this.asks.get(request);
    if (!p) return;
    const { ask } = p;
    this.d.mail.post({
      to: p.to,
      from: p.child,
      kind: ask.kind === "permission" ? "needs_decision" : "needs_answer",
      body: {
        request_id: request,
        ...(ask.kind === "permission"
          ? {
              action: ask.title,
              ...(ask.input === undefined ? {} : { input: ask.input }),
              choices: ["allow", "deny"],
            }
          : { question: ask.message, form: ask.schema }),
        ...(p.ignored > 0
          ? {
              reminder: `Still unanswered (reminder ${p.ignored}). The helper is blocked until you call agents__answer with this request_id.`,
            }
          : {}),
        ...(p.to === this.d.sessions.raw(p.child)?.parent
          ? {}
          : {
              escalated:
                "The helper's own lead did not answer this; it is now yours to answer.",
            }),
      },
    });
  }

  private drop(request: string, s: Settled): void {
    const p = this.asks.get(request);
    if (!p) return;
    this.asks.delete(request);
    p.withdraw?.();
    p.owner?.abort();
    p.resolve(s);
  }
}
