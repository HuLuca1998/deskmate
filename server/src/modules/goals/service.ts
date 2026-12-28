import type { KernelTool } from "../../chat/dispatch/tools.ts";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import {
  type CheckResult,
  type Criterion,
  type Goal,
  OVERALL_CRITERION,
  readGoals,
  rejected,
  spinning,
  unmet,
} from "../../contract/chat/goal.ts";
import { isRec } from "../../contract/chat/shape.ts";
import type { EventHub } from "../../http/events-hub.ts";
import type { JsonFile } from "../../store/json-file.ts";
import { readVerdicts, reviewPrompt } from "./review.ts";
import { continueEnvelope, goalTools, wrapUpEnvelope } from "./text.ts";

/**
 * 主对话的目标（adr-026 §3.14、§3.15）：主人设，Deskmate 管。主对话一轮结束、名下没人在干时来这里：
 * 1. Deskmate 自己在项目里跑完成标准里的命令（不信 agent 说的「测试过了」）；
 * 2. 没命令的那几条要 agent 用 goal__claim 逐条举证；
 * 3. 都过了记成 claimed，等主人说了算；没过就发下一轮，写明还差哪几条。
 * 预算用完只发一轮收尾；连续几次检查工作区都没变、或者改回了以前的样子，就停下来报给主人。
 * 前两道过了再请一个验收角色逐条判（review.ts）：判了不过的，理由原样发回去，算一次返工。
 */

export interface GoalDeps {
  file: JsonFile;
  events: EventHub;
  /** 这个对话还在不在、是不是主对话、信封的标记、项目目录 */
  session(id: string): { root: boolean; mark: string; cwd: string } | undefined;
  /** 往主对话里发一轮话（Deskmate 自动发的，不是主人说的）；发不出去回 false */
  send(id: string, text: string): boolean;
  /** 在项目目录里跑一条检查命令：退出码是不是 0、输出的尾巴 */
  run(cwd: string, command: string): Promise<{ ok: boolean; tail: string }>;
  /** 工作区现在的指纹：内容一样就一样 */
  fingerprint(cwd: string): Promise<string>;
  /**
   * 第三道：请一个验收角色在这个对话的项目里看一遍，回它最后说的话；没有这一项、请不来（回 undefined）就跳过这一道
   */
  review?(session: string, prompt: string): Promise<string | undefined>;
  /** 同一条标准最多被验收角色打回几次 */
  maxRework?: number;
  /** 连续几次检查指纹不变算没进展 */
  stallAfter?: number;
}

export interface GoalInput {
  session?: unknown;
  objective?: unknown;
  criteria?: unknown;
  maxTurns?: unknown;
  maxMinutes?: unknown;
}

export const GOAL_ACTIONS = [
  "pause",
  "resume",
  "accept",
  "reject",
  "clear",
] as const;
export type GoalAction = (typeof GOAL_ACTIONS)[number];

const STALL_AFTER = 3;
const MAX_REWORK = 3;
const positive = (v: unknown) =>
  typeof v === "number" && Number.isInteger(v) && v > 0 ? v : undefined;

export class GoalService {
  private readonly d: GoalDeps;
  private goals: Goal[];
  /** 正在跑检查的：同一个对话不叠着跑 */
  private readonly checking = new Set<string>();

  constructor(deps: GoalDeps) {
    this.d = deps;
    this.goals = readGoals(
      (deps.file.read() as { goals?: unknown } | null)?.goals,
    );
    this.recover();
  }

  /**
   * app 重启后：还标着「进行中」的目标其实没有一轮在跑，也没有东西再来检查它（检查只在一轮结束时做），
   * 界面这时只给「暂停」，主人没办法让它接着跑。收成停下并写明是重启打断的：界面于是给「继续」，
   * 点了当场发出下一轮（product.md 第 128 条 2026-12-28 补记）。不自动接着跑：那一轮做到哪儿了不知道
   */
  private recover(): void {
    if (!this.goals.some((g) => g.status === "active")) return;
    const now = Date.now();
    this.goals = this.goals.map((g) =>
      g.status === "active"
        ? {
            ...g,
            status: "blocked",
            reason: "goal.interrupted",
            updatedAt: now,
          }
        : g,
    );
    this.d.file.write({ goals: this.goals });
  }

  get(session: string): Goal | undefined {
    return this.goals.find((g) => g.session === session);
  }

  /** 主人设目标（或整个换掉）：只能设给主对话。完成标准没给 id 的按顺序编号 */
  save(input: GoalInput): Goal {
    const session = typeof input.session === "string" ? input.session : "";
    if (!this.d.session(session)?.root)
      throw new ApiError(ERRORS.invalid, { field: "session" });
    const objective =
      typeof input.objective === "string" ? input.objective.trim() : "";
    if (!objective || objective.length > 8000)
      throw new ApiError(ERRORS.invalid, { field: "objective" });
    const criteria: Criterion[] = [];
    for (const raw of Array.isArray(input.criteria) ? input.criteria : []) {
      const text = isRec(raw) && typeof raw.text === "string" ? raw.text : raw;
      if (typeof text !== "string" || !text.trim()) continue;
      const command =
        isRec(raw) && typeof raw.command === "string" && raw.command.trim()
          ? raw.command.trim().slice(0, 2000)
          : undefined;
      criteria.push({
        id: `c${criteria.length + 1}`,
        text: text.trim().slice(0, 1000),
        ...(command ? { command } : {}),
      });
      if (criteria.length >= 50) break;
    }
    // 没给完成标准：整个目标当一条，照样要举证、要验收，不然第一次检查就算达成了
    if (criteria.length === 0)
      criteria.push({
        id: "c1",
        text: OVERALL_CRITERION,
      });
    const now = Date.now();
    const maxTurns = positive(input.maxTurns);
    const maxMinutes = positive(input.maxMinutes);
    const goal: Goal = {
      session,
      objective,
      criteria,
      ...(maxTurns ? { maxTurns } : {}),
      ...(maxMinutes ? { maxMinutes } : {}),
      status: "active",
      turns: 0,
      startedAt: now,
      updatedAt: now,
      checks: [],
      evidence: {},
      prints: [],
      rejections: {},
    };
    this.put(goal);
    return goal;
  }

  /** 主人的几个动作：暂停、继续、认可（达成）、打回（接着干）、清掉 */
  act(session: string, action: GoalAction, note?: string): Goal | undefined {
    const g = this.get(session);
    if (!g) throw new ApiError(ERRORS.invalid, { field: "session" });
    if (action === "clear") {
      this.goals = this.goals.filter((x) => x.session !== session);
      this.changed(session);
      return undefined;
    }
    const next: Goal = { ...g, updatedAt: Date.now() };
    delete next.reason;
    if (action === "pause") next.status = "paused";
    else if (action === "accept") next.status = "achieved";
    else {
      // 继续、打回：重新开始算空转；打回的清掉举证，带上主人的话接着干
      next.status = "active";
      next.prints = [];
      next.rejections = {};
      if (action === "reject") next.evidence = {};
    }
    this.put(next);
    // 继续也要真的发一轮：以前只把状态改回「进行中」，没有任何一轮被发出去，要等主人自己再说一句话
    // （预算已经用完的不发：发了也只是一轮收尾，等主人加预算或自己说话）
    if (action === "reject" || (action === "resume" && !spent(next)))
      this.continueWith(next, note);
    return this.get(session) ?? next;
  }

  /** 对话删了：目标一起清 */
  forget(session: string): void {
    if (!this.get(session)) return;
    this.goals = this.goals.filter((g) => g.session !== session);
    this.changed(session);
  }

  // —— 给网关的 ——

  /**
   * 主对话一直有这两个工具，不管现在有没有目标：agent 在会话建立时就取了工具清单，
   * 目标是之后才设的（真 codex 实测：只在有目标时才给，它会说「举证的工具不可用」）。子对话没有
   */
  tools(session: string): KernelTool[] {
    return this.d.session(session)?.root ? goalTools() : [];
  }

  call(
    session: string,
    name: string,
    args: unknown,
  ): { text: string; isError: boolean } | undefined {
    const g = this.get(session);
    if (name === "goal__get")
      return g
        ? { text: JSON.stringify(brief(g)), isError: false }
        : { text: "No goal is set for this conversation.", isError: true };
    if (name !== "goal__claim") return undefined;
    if (g?.status !== "active")
      return { text: "There is no active goal to claim.", isError: true };
    const given = isRec(args) && isRec(args.evidence) ? args.evidence : {};
    const evidence: Record<string, string> = {};
    for (const c of g.criteria) {
      const v = given[c.id];
      if (typeof v === "string" && v.trim())
        evidence[c.id] = v.trim().slice(0, 2000);
    }
    this.put({ ...g, evidence, updatedAt: Date.now() });
    const missing = g.criteria.filter((c) => !evidence[c.id]);
    return {
      text: JSON.stringify({
        recorded: Object.keys(evidence),
        missing_evidence: missing.map((c) => c.id),
        note: "Deskmate will now run its own checks. If any criterion is not actually met, you will be asked to continue.",
      }),
      isError: false,
    };
  }

  // —— 一轮结束 ——

  /**
   * 主对话一轮结束、名下没有在干的下级、没有要发给它的话时由派遣那一层来叫。
   * stop 是这一轮怎么结束的：主人点了停止（cancelled）就不续跑，等主人再说话。
   * agent 出错收场的（error：起不来、掉了登录、进程退了）也不续跑：再发一轮只会再错一次，
   * 以前连错几轮之后被当成「没进展」停下，说的不是真原因。直接停下并说是 agent 出错，主人修好了点继续
   */
  async idle(session: string, stop: string): Promise<void> {
    const g = this.get(session);
    const s = this.d.session(session);
    if (!s || g?.status !== "active" || stop === "cancelled") return;
    if (stop === "error") {
      this.put({ ...g, status: "blocked", reason: "goal.agentError" });
      return;
    }
    if (this.checking.has(session)) return;
    this.checking.add(session);
    try {
      await this.evaluate(g, s.cwd);
    } finally {
      this.checking.delete(session);
    }
  }

  private async evaluate(g: Goal, cwd: string): Promise<void> {
    const checks: CheckResult[] = [];
    for (const c of g.criteria) {
      if (c.command === undefined) continue;
      const r = await this.d
        .run(cwd, c.command)
        .catch((err) => ({ ok: false, tail: String(err) }));
      checks.push({ id: c.id, ok: r.ok, tail: r.tail.slice(-4000) });
    }
    const passed = checks.filter((k) => k.ok).length;
    const print = `${await this.d.fingerprint(cwd).catch(() => "?")}|${passed}`;
    // 跑检查的这段时间里主人可能改了目标：以现在的为准
    const now = this.get(g.session);
    if (now?.status !== "active" || now.startedAt !== g.startedAt) return;
    let next: Goal = {
      ...now,
      checks,
      prints: [...now.prints, print].slice(-50),
      updatedAt: Date.now(),
    };
    delete next.review;
    if (unmet(next).length === 0) {
      // 前两道过了才走第三道：验收角色逐条判。请不来、读不懂它的话就跳过，不拦也不冒充通过
      const said = await this.d
        .review?.(g.session, reviewPrompt(next))
        .catch(() => undefined);
      const fresh = this.get(g.session);
      if (fresh?.status !== "active" || fresh.startedAt !== g.startedAt) return;
      const review = said === undefined ? undefined : readVerdicts(said, next);
      next = {
        ...next,
        evidence: fresh.evidence,
        ...(review ? { review } : {}),
      };
      if (rejected(next).length === 0) {
        next.status = "claimed";
        this.put(next);
        return;
      }
      // 返工没完没了：同一条被打回超过上限就停，等主人决定换人、改标准还是放弃
      const rejections = { ...next.rejections };
      for (const v of rejected(next))
        rejections[v.id] = (rejections[v.id] ?? 0) + 1;
      next = { ...next, rejections };
      const limit = this.d.maxRework ?? MAX_REWORK;
      if (Object.values(rejections).some((n) => n > limit)) {
        this.put({ ...next, status: "blocked", reason: "goal.rework" });
        return;
      }
    }
    const spin = spinning(next.prints, this.d.stallAfter ?? STALL_AFTER);
    if (spin) {
      next = { ...next, status: "blocked", reason: `goal.${spin}` };
      this.put(next);
      return;
    }
    if (spent(next)) {
      // 预算用完：只发一轮收尾，然后停
      next.status = "exhausted";
      this.put(next);
      const mark = this.d.session(next.session)?.mark ?? "";
      this.d.send(next.session, wrapUpEnvelope(mark, next));
      return;
    }
    this.continueWith(next);
  }

  /** 发下一轮：写明还差哪几条、预算还剩多少；发出去了才算一轮 */
  private continueWith(g: Goal, note?: string): void {
    const mark = this.d.session(g.session)?.mark ?? "";
    // 上次没发出去的那句主人的话（那时对话正忙）这次带上
    const words = note ?? g.pendingNote;
    const { pendingNote: _sent, ...rest } = g;
    if (this.d.send(g.session, continueEnvelope(mark, g, words)))
      this.put({ ...rest, turns: g.turns + 1, updatedAt: Date.now() });
    else this.put(words ? { ...rest, pendingNote: words.slice(0, 4000) } : g);
  }

  flush(): void {
    this.d.file.flush();
  }

  private put(g: Goal): void {
    this.goals = [...this.goals.filter((x) => x.session !== g.session), g];
    this.changed(g.session);
  }

  private changed(session: string): void {
    this.d.file.write({ goals: this.goals });
    this.d.events.publish("goals.changed", {
      session,
      goal: this.get(session) ?? null,
    });
  }
}

const reviewOf = (g: Goal, id: string) => {
  const v = g.review?.find((x) => x.id === id);
  return v?.pass === false ? { reviewer_rejected: v.reason } : {};
};

/** 给 agent 看的目标：最终状态、每一条过没过、预算 */
function brief(g: Goal): Record<string, unknown> {
  const open = new Set(unmet(g).map((c) => c.id));
  return {
    objective: g.objective,
    criteria: g.criteria.map((c) => ({
      id: c.id,
      text: c.text,
      verified_by: c.command ? `Deskmate runs: ${c.command}` : "your evidence",
      met: !open.has(c.id),
      ...reviewOf(g, c.id),
    })),
    turns_used: g.turns,
    ...(g.maxTurns === undefined ? {} : { max_turns: g.maxTurns }),
    ...(g.maxMinutes === undefined ? {} : { max_minutes: g.maxMinutes }),
    status: g.status,
  };
}

/** 预算（轮数、时间）用完了没有 */
function spent(g: Goal): boolean {
  const minutes = (Date.now() - g.startedAt) / 60_000;
  return (
    (g.maxTurns !== undefined && g.turns >= g.maxTurns) ||
    (g.maxMinutes !== undefined && minutes >= g.maxMinutes)
  );
}
