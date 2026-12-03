import { randomUUID } from "node:crypto";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import type { AskAnswer, AskContent } from "../../contract/chat/events.ts";
import {
  type OwnerRequest,
  readOwnerRequest,
} from "../../contract/chat/views.ts";
import type { EventHub } from "../../http/events-hub.ts";
import type { JsonFile } from "../../store/json-file.ts";

/**
 * 找主人（内核五样之一，adr-004 §7、adr-017 §5）：agent 要主人答复的事落成一条记录，存盘、推给界面，没有超时。
 * 内存里只留「答了以后往哪儿回」的那一下；进程没了（resolver 不在了）就由会话那一层把它判成失效。
 */

export type Settled =
  | { state: "answered"; answer: AskAnswer }
  | { state: "expired" | "cancelled" };

export class OwnerService {
  private readonly file: JsonFile;
  private readonly events: EventHub;
  private readonly pending = new Map<string, OwnerRequest>();
  private readonly waiters = new Map<string, (s: Settled) => void>();

  constructor(file: JsonFile, events: EventHub) {
    this.file = file;
    this.events = events;
    const raw = file.read();
    if (typeof raw === "object" && raw !== null && "requests" in raw) {
      const list = (raw as { requests: unknown }).requests;
      if (Array.isArray(list))
        for (const r of list) {
          const req = readOwnerRequest(r);
          if (req) this.pending.set(req.id, req);
        }
    }
  }

  list(): OwnerRequest[] {
    return [...this.pending.values()].sort((a, b) => a.createdAt - b.createdAt);
  }

  /** 开一条：回它的 id 和「主人答了 / 失效了」的那个 promise */
  open(
    sessionId: string,
    ask: AskContent,
  ): { id: string; settled: Promise<Settled> } {
    const id = randomUUID();
    const req: OwnerRequest = { id, sessionId, ask, createdAt: Date.now() };
    this.pending.set(id, req);
    const settled = new Promise<Settled>((resolve) => {
      this.waiters.set(id, resolve);
    });
    this.changed();
    return { id, settled };
  }

  /** 主人答了：答复要和请求对得上（权限选的是给的选项之一、表单的回表单） */
  answer(id: string, answer: AskAnswer): void {
    const req = this.pending.get(id);
    const waiter = this.waiters.get(id);
    if (!req || !waiter) throw new ApiError(ERRORS.chatAskNotFound);
    if (req.ask.kind !== answer.kind)
      throw new ApiError(ERRORS.invalid, { field: "answer.kind" });
    if (
      answer.kind === "permission" &&
      req.ask.kind === "permission" &&
      !req.ask.options.some((o) => o.id === answer.optionId)
    )
      throw new ApiError(ERRORS.invalid, { field: "answer.optionId" });
    this.settle(id, { state: "answered", answer });
  }

  /** agent 撤回了这个请求，或别的原因不再等 */
  close(id: string, state: "expired" | "cancelled"): void {
    if (this.pending.has(id)) this.settle(id, { state });
  }

  /** 某个对话名下没答的：一并判成失效或取消（进程退了、这一轮停了） */
  settleSession(sessionId: string, state: "expired" | "cancelled"): void {
    for (const req of this.list())
      if (req.sessionId === sessionId) this.settle(req.id, { state });
  }

  /** 存盘里有、内存里没人等的（app 重启前留下的）：交出来由会话那一层记成失效，然后删掉 */
  takeOrphans(): OwnerRequest[] {
    const out = this.list().filter((r) => !this.waiters.has(r.id));
    for (const r of out) this.pending.delete(r.id);
    if (out.length > 0) this.changed();
    return out;
  }

  flush(): void {
    this.file.flush();
  }

  private settle(id: string, s: Settled): void {
    const waiter = this.waiters.get(id);
    this.pending.delete(id);
    this.waiters.delete(id);
    this.changed();
    waiter?.(s);
  }

  private changed(): void {
    this.file.write({ requests: this.list() });
    this.events.publish("owner.changed", this.list());
  }
}
