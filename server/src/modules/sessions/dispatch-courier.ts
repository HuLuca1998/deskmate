import { type Notice, Outbox } from "../../chat/dispatch/outbox.ts";
import { noticeEnvelope } from "../../chat/dispatch/text.ts";
import type { JsonFile } from "../../store/json-file.ts";
import type { SessionService } from "./service.ts";

/**
 * 派活里「把话送到」的那一部分（adr-026 §3.4）：给上级的通知、等某个对话这一轮结束再发给它的话。
 * - 通知先落盘（Outbox），投出去才删；
 * - 上级正挂在「等待」工具里就立刻返回；空闲就攒一小会儿发一轮话叫醒；正忙就留着，它这一轮结束时再来。
 */

// 上限要短过 agent 自己的工具超时（codex、agy 都在一分钟上下）：它那头先放弃的话，
// 这边还挂着的等待会把之后到的通知吃掉（交给一个没人听的调用，盘上也删了）
const WAIT_DEFAULT_S = 30;
const WAIT_MAX_S = 45;

export interface Queued {
  text: string;
  from?: string;
}

/** 给上级看的一条事件 */
const event = (n: Notice) => ({ from: n.from, type: n.kind, ...n.body });

export class Courier {
  readonly outbox: Outbox;
  private readonly sessions: SessionService;
  private readonly wakeMs: number;
  /** 上级正挂在「等待」工具里 */
  private readonly waiters = new Map<string, (n: Notice[]) => void>();
  /** 等这个对话这一轮结束再发给它的话（上级排队的、打断后的新方向） */
  private readonly queued = new Map<string, Queued[]>();
  private readonly waking = new Map<string, NodeJS.Timeout>();
  /** 这个对话现在不许叫醒（主人点了停止，等他再说话）；通知照留在盘上 */
  private readonly muted: (id: string) => boolean;

  constructor(d: {
    sessions: SessionService;
    file: JsonFile;
    wakeMs: number;
    muted?: (id: string) => boolean;
  }) {
    this.sessions = d.sessions;
    this.wakeMs = d.wakeMs;
    this.muted = d.muted ?? (() => false);
    this.outbox = new Outbox(d.file);
  }

  /** 发一条通知给上级 */
  post(n: Omit<Notice, "id" | "at">): void {
    if (!this.sessions.raw(n.to)) return;
    this.outbox.add(n);
    const waiter = this.waiters.get(n.to);
    if (waiter) {
      this.waiters.delete(n.to);
      waiter(this.take(n.to));
      return;
    }
    // 正忙的不打扰：它这一轮结束时会来叫醒
    if (!this.sessions.busy(n.to)) this.wake(n.to);
  }

  /** 这个对话有没有还没投出去的通知 */
  has(to: string): boolean {
    return this.outbox.pending(to).length > 0;
  }

  /** 「等待」工具：有就立刻回，没有就等到有或到点 */
  wait(me: string, timeout: unknown): Promise<Record<string, unknown>> {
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

  /**
   * 这个对话这一轮结束了（或被停、被忘掉）：还挂着的「等待」已经没人听，空着结掉。
   * 不结的话，之后到的通知会被它取走、从盘上删掉，上级永远不知道下级交了活
   */
  release(id: string): void {
    const waiter = this.waiters.get(id);
    if (!waiter) return;
    this.waiters.delete(id);
    waiter([]);
  }

  /** 攒一小会儿再发一轮话叫醒：前后脚到的并成一轮。发成功才从盘上删 */
  wake(to: string): void {
    if (this.waking.has(to) || this.muted(to)) return;
    const timer = setTimeout(() => {
      this.waking.delete(to);
      const s = this.sessions.raw(to);
      if (!s) {
        this.outbox.drop((n) => n.to === to);
        return;
      }
      // 归档了的不叫：发话会让它自己取消归档、重新起进程跑一轮。通知留在盘上，主人恢复它之后再投
      if (s.archivedAt !== undefined) return;
      const ns = this.outbox.pending(to);
      if (ns.length === 0 || this.sessions.busy(to) || this.muted(to)) return;
      const from = ns.every((n) => n.from === ns[0]?.from)
        ? ns[0]?.from
        : undefined;
      try {
        this.sessions.send(to, noticeEnvelope(s.mark ?? s.id.slice(0, 8), ns), {
          ...(from === undefined ? {} : { from }),
        });
        this.outbox.done(ns.map((n) => n.id));
      } catch {
        // 没发出去（正好又忙了）：留在盘上，它这一轮结束再来
      }
    }, this.wakeMs);
    timer.unref?.();
    this.waking.set(to, timer);
  }

  /** 排一句话，等这个对话这一轮结束再发；first 是插到最前面（打断后的新方向） */
  queue(id: string, item: Queued, first = false): void {
    const q = this.queued.get(id) ?? [];
    if (first) q.unshift(item);
    else q.push(item);
    this.queued.set(id, q);
  }

  /** 取出下一句排着的话 */
  next(id: string): Queued | undefined {
    return this.queued.get(id)?.shift();
  }

  /** 这个对话不要了（被停）：排着的话、和它有关的通知都丢掉 */
  forget(id: string): void {
    this.release(id);
    this.queued.delete(id);
    this.outbox.drop((n) => n.from === id || n.to === id);
  }

  private take(to: string): Notice[] {
    const ns = this.outbox.pending(to);
    this.outbox.done(ns.map((n) => n.id));
    return ns;
  }
}
