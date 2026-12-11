import { Echoes, type Repeat, TurnCalls } from "../../chat/dispatch/spin.ts";
import type { ToolPatch } from "../../contract/chat/events.ts";
import type { SessionService } from "./service.ts";

/**
 * 盯着每个对话正在跑的这一轮有没有空转（adr-026 §3.15）：同一个调用反复失败、反复轮询。
 * 认出来不悄悄杀掉：在对话里记一句为什么停、停下这一轮；这一轮结束时派遣那一层来取原因，往上报。
 */

const words = (r: Repeat) =>
  r.kind === "failing"
    ? `Deskmate stopped this turn: the same call failed ${r.times} times in a row with the same input (${r.title}). Repeating it will not help; it needs a different approach or a decision.`
    : `Deskmate stopped this turn: the same call was repeated ${r.times} times in a row with the same input (${r.title}). This looks like polling without progress.`;

export class Watch {
  readonly echoes = new Echoes();
  private readonly sessions: SessionService;
  private readonly limits: { failing: number; polling: number } | undefined;
  private readonly turns = new Map<string, TurnCalls>();
  private readonly stuck = new Map<string, string>();

  constructor(
    sessions: SessionService,
    limits?: { failing: number; polling: number },
  ) {
    this.sessions = sessions;
    this.limits = limits;
  }

  /** 这个对话来了一条工具事件 */
  tool(id: string, patch: ToolPatch): void {
    if (this.stuck.has(id)) return;
    let calls = this.turns.get(id);
    if (!calls) {
      calls = new TurnCalls(this.limits);
      this.turns.set(id, calls);
    }
    const hit = calls.add(patch);
    if (!hit) return;
    const why = words(hit);
    this.stuck.set(id, why);
    this.sessions.note(id, { t: Date.now(), type: "notice", text: why });
    void this.sessions.cancel(id);
  }

  /** 这一轮结束了：是被上面停下的就回原因（只回一次） */
  ended(id: string): string | undefined {
    this.turns.delete(id);
    const why = this.stuck.get(id);
    this.stuck.delete(id);
    return why;
  }

  forget(id: string): void {
    this.turns.delete(id);
    this.stuck.delete(id);
    this.echoes.forget(id);
  }
}
