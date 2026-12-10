import { arr, dict, int, lit, num, type Out, obj, opt, str } from "./shape.ts";
import { AGENT_IDS, JOB_STATES } from "./views.ts";

/**
 * 子代理的角色和每次调用的记录（adr-026 §3.9，product.md 第 129 条）：主人在菜单里配，agent 也能按任务现建。
 * 派子 agent 必须带角色代码；每次调用记一行，上级给它打分。形状只在这里声明一遍。
 */

/** 角色代码：小写字母、数字、连字符，agent 派活时写的就是它 */
export const ROLE_CODE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const code = (v: unknown) =>
  typeof v === "string" && ROLE_CODE.test(v) ? v : undefined;

const role = obj({
  code,
  name: str(100),
  /** 用哪家 agent */
  agent: lit(AGENT_IDS),
  /** 这家 agent 的配置项 id → 值：模型、思考深度、权限档……和对话里「主人选过的」同一种写法 */
  chosen: (v: unknown) => dict(str(500), 50)(v) ?? {},
  /** 大概在哪些场景用：主 agent 按它挑角色 */
  scenes: (v: unknown) => arr(str(300), 30)(v) ?? [],
  /** 角色介绍：子 agent 要扮演的角色，追加进它的系统提示词 */
  intro: str(4000),
  /** 谁建的：主人在菜单里建的，还是 agent 按任务现建的 */
  by: lit(["owner", "agent"] as const),
  createdAt: num,
  updatedAt: num,
});
export type Role = Out<typeof role>;
export const readRoles = (raw: unknown): Role[] => arr(role, 500)(raw) ?? [];

/**
 * 一次调用：id 就是那个子对话的 id。记的是当时实际用的 agent 和配置（角色后来改了，前后的分数不混）。
 * 这一行不跟着对话删：对话没了统计还在
 */
const call = obj({
  id: str(64),
  role: code,
  agent: lit(AGENT_IDS),
  chosen: (v: unknown) => dict(str(500), 50)(v) ?? {},
  parent: str(64),
  startedAt: num,
  endedAt: opt(num),
  result: opt(lit(JOB_STATES)),
  /** 交活时上下文用了多少 */
  used: opt(num),
  /** 上级给的分 0–100、这是什么类型的活、一句理由 */
  score: opt(int),
  taskType: opt(str(100)),
  reason: opt(str(1000)),
  /** 主人另打的分：不盖掉上级打的 */
  ownerScore: opt(int),
});
export type RoleCall = Out<typeof call>;
export const readCalls = (raw: unknown): RoleCall[] =>
  arr(call, 100_000)(raw) ?? [];

export interface RoleStats {
  calls: number;
  rated: number;
  /** 上级打的分的平均（没评的不算）；一个都没评是 undefined */
  average?: number;
}

/** 每个角色的调用次数和平均分 */
export function statsOf(calls: readonly RoleCall[]): Record<string, RoleStats> {
  const sums = new Map<string, { calls: number; rated: number; sum: number }>();
  for (const c of calls) {
    const s = sums.get(c.role) ?? { calls: 0, rated: 0, sum: 0 };
    s.calls += 1;
    if (c.score !== undefined) {
      s.rated += 1;
      s.sum += c.score;
    }
    sums.set(c.role, s);
  }
  const out: Record<string, RoleStats> = {};
  for (const [k, s] of sums)
    out[k] =
      s.rated > 0
        ? {
            calls: s.calls,
            rated: s.rated,
            average: Math.round(s.sum / s.rated),
          }
        : { calls: s.calls, rated: 0 };
  return out;
}

/** 0–100 的整数分；别的回 undefined */
export const scoreOf = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 100
    ? v
    : undefined;
