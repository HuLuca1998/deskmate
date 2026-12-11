import type { ToolPatch } from "../../contract/chat/events.ts";

/**
 * 一轮里的空转（adr-026 §3.15）：同一个调用反复失败、同一个调用反复做（轮询）。
 * 喂进来的是这一轮的工具事件（一条条的补丁），认的是「最近连着做完的几个调用是不是一模一样」。纯的，不碰会话。
 */

export interface Repeat {
  kind: "failing" | "polling";
  title: string;
  times: number;
}

interface Call {
  sign: string;
  title: string;
  failed: boolean;
}

/** 连着失败几次算卡住；连着一模一样做几次算轮询 */
export const SPIN = { failing: 4, polling: 10 } as const;

/** 等下级的那个工具本来就是挂着等，不算轮询 */
const WAITS = /agents__wait/;

export class TurnCalls {
  private readonly open = new Map<
    string,
    { title: string; kind: string; input: string }
  >();
  private readonly done: Call[] = [];
  private readonly limits: { failing: number; polling: number };

  constructor(limits: { failing: number; polling: number } = SPIN) {
    this.limits = limits;
  }

  /** 来一条工具补丁；这一下让「连着一模一样」到了数就回是哪一种，只在刚到数的那一下回 */
  add(patch: ToolPatch): Repeat | undefined {
    const have = this.open.get(patch.id) ?? { title: "", kind: "", input: "" };
    if (patch.title !== undefined) have.title = patch.title;
    if (patch.kind !== undefined) have.kind = patch.kind;
    if (patch.input !== undefined) have.input = patch.input;
    if (patch.status !== "completed" && patch.status !== "failed") {
      this.open.set(patch.id, have);
      return undefined;
    }
    this.open.delete(patch.id);
    const failed =
      patch.status === "failed" ||
      (patch.exit !== undefined && patch.exit !== 0);
    const call: Call = {
      sign: `${have.kind}|${have.title}|${have.input}`,
      title: have.title,
      failed,
    };
    this.done.push(call);
    // 说不出是哪个调用的（没标题没输入）不认；等下级的不认
    if (call.sign === "||" || WAITS.test(call.sign)) return undefined;
    let same = 0;
    let failing = 0;
    for (let i = this.done.length - 1; i >= 0; i--) {
      const c = this.done[i];
      if (c?.sign !== call.sign) break;
      same += 1;
      if (c.failed && failing === same - 1) failing += 1;
    }
    if (failed && failing === this.limits.failing)
      return { kind: "failing", title: call.title, times: failing };
    if (same === this.limits.polling)
      return { kind: "polling", title: call.title, times: same };
    return undefined;
  }
}

/** 同一对会话之间一模一样的话连着出现了几次（§3.15「上下级来回传同样的话」）：只记最近一句 */
export class Echoes {
  private readonly last = new Map<string, { text: string; times: number }>();

  /** 记一句，回这是连着第几次一模一样 */
  add(from: string, to: string, text: string): number {
    const key = `${from}>${to}`;
    const have = this.last.get(key);
    const times = have?.text === text ? have.times + 1 : 1;
    this.last.set(key, { text, times });
    return times;
  }

  forget(id: string): void {
    for (const key of this.last.keys())
      if (key.startsWith(`${id}>`) || key.endsWith(`>${id}`))
        this.last.delete(key);
  }
}
