import {
  arr,
  bool,
  dict,
  int,
  lit,
  num,
  type Out,
  obj,
  opt,
  str,
} from "./shape.ts";

/**
 * 主对话的目标（adr-026 §3.14、§3.15，product.md 第 128 条）：主人设给主对话，Deskmate 自己管。
 * 没达成就接着发下一轮；达没达成不由干活的 agent 说了算；空转、预算用完就停下来报给主人。
 */

/** 没给完成标准时那一条：发给 agent 用这句英文，界面上认出它换成主人的话（找茬 C13） */
export const OVERALL_CRITERION = "The objective as a whole is achieved.";

export const GOAL_STATUSES = [
  /** 在做：一轮结束没达成就接着发下一轮 */
  "active",
  /** 主人暂停了 */
  "paused",
  /** 空转了（没进展、改过来又改回去、同一条被验收打回太多次）：停止续跑，等主人 */
  "blocked",
  /** 预算用完：收尾那一轮发过了，不再续跑 */
  "exhausted",
  /** Deskmate 的检查过了、agent 逐条举了证：等主人说了算 */
  "claimed",
  /** 主人确认达成 */
  "achieved",
] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];

const criterion = obj({
  id: str(40),
  /** 这一条要达到什么 */
  text: str(1000),
  /** 拿什么证明：有命令的由 Deskmate 在项目里跑，看退出码；没有的要 agent 举证 */
  command: opt(str(2000)),
});
export type Criterion = Out<typeof criterion>;

const check = obj({
  id: str(40),
  ok: bool,
  /** 命令输出的尾巴 */
  tail: str(4000),
});
export type CheckResult = Out<typeof check>;

const verdict = obj({
  id: str(40),
  /** 过、不过；没有就是判断不了 */
  pass: opt(bool),
  reason: str(1000),
});
export type Verdict = Out<typeof verdict>;

const goal = obj({
  session: str(64),
  /** 要达到的最终状态：主人的原话，不改写 */
  objective: str(8000),
  criteria: (v: unknown) => arr(criterion, 50)(v) ?? [],
  /** 预算：最多续跑几轮、最多多少分钟；不给就不限 */
  maxTurns: opt(int),
  maxMinutes: opt(int),
  status: lit(GOAL_STATUSES),
  /** 已经续跑了几轮 */
  turns: int,
  startedAt: num,
  updatedAt: num,
  /** 停下来的原因（blocked 时）：给主人看的一句话的键 */
  reason: opt(str(200)),
  /** 最近一次 Deskmate 跑的检查 */
  checks: (v: unknown) => arr(check, 50)(v) ?? [],
  /** agent 申报完成时逐条举的证：条目 id → 证据在哪 */
  evidence: (v: unknown) => dict(str(2000), 50)(v) ?? {},
  /** 每次检查时工作区的指纹，最近的在后：认「没进展」和「改回去了」用 */
  prints: (v: unknown) => arr(str(100), 50)(v) ?? [],
  /** 每一条被验收角色打回了几次：超过上限就不再返工（§3.15） */
  rejections: (v: unknown) => dict(int, 51)(v) ?? {},
  /** 最近一次验收角色逐条的判定（第三道）；没验过、没验成就没有 */
  review: opt(arr(verdict, 51)),
  /** 主人打回时写的话还没发出去（那时对话正忙）：下一次续跑带上再清 */
  pendingNote: opt(str(4000)),
});
export type Goal = Out<typeof goal>;
export const readGoals = (raw: unknown): Goal[] => arr(goal, 2000)(raw) ?? [];
export const readGoal = goal;

/** 哪几条还没过：有命令的看检查结果，没命令的看有没有举证 */
export function unmet(g: Goal): Criterion[] {
  return g.criteria.filter((c) =>
    c.command !== undefined
      ? g.checks.find((k) => k.id === c.id)?.ok !== true
      : !g.evidence[c.id]?.trim(),
  );
}

/** 验收角色判了不过的那几条 */
export const rejected = (g: Goal): Verdict[] =>
  (g.review ?? []).filter((v) => v.pass === false);

/** 没进展、改回去了的认定（adr-026 §3.15）：prints 是每次检查时的指纹，最近的在后 */
export function spinning(
  prints: readonly string[],
  stallAfter: number,
): "stalled" | "oscillating" | undefined {
  const last = prints.at(-1);
  if (last === undefined) return undefined;
  // 连续几次指纹都一样：一轮一轮没进展
  const tail = prints.slice(-stallAfter);
  if (tail.length === stallAfter && tail.every((p) => p === last))
    return "stalled";
  // 回到了更早出现过的样子（中间变过）：改过来又改回去
  const previous = prints.at(-2);
  if (previous !== last && prints.slice(0, -2).includes(last))
    return "oscillating";
  return undefined;
}
