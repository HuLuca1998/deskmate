import {
  arr,
  dict,
  int,
  lit,
  num,
  type Out,
  obj,
  opt,
  type Shape,
  str,
} from "./shape.ts";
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
  /** 按固定的几个维度分开打的分（DIMENSIONS），0–100；没按维度打就没有 */
  dims: opt(dict(int, 10)),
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

/**
 * 打分的固定维度（adr-026 §3.9）：只打一个总分会挤在高位，分开问才看得出差别。
 * correct 结果对不对；complete 任务书要的做全了没有；on_brief 有没有跑题、越界；efficient 来回返工、要的决策多不多
 */
export const DIMENSIONS = [
  "correct",
  "complete",
  "on_brief",
  "efficient",
] as const;

/** 读按维度打的分：只留认识的维度里合法的分；一个都没有回 undefined */
export function dimsOf(raw: unknown): Record<string, number> | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const out: Record<string, number> = {};
  for (const d of DIMENSIONS) {
    const v = scoreOf((raw as Record<string, unknown>)[d]);
    if (v !== undefined) out[d] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** 一种「agent + 配置 + 任务类型」的客观数字和分数：主人据此看什么活适合什么配置 */
export interface ConfigStats {
  agent: RoleCall["agent"];
  chosen: Record<string, string>;
  /** 上级打分时写的任务类型；没写的归在一起（undefined） */
  taskType?: string;
  calls: number;
  /** 交了活的里面，正常做完的、出错或被停或跑到上限的 */
  done: number;
  failed: number;
  rated: number;
  average?: number;
  ownerAverage?: number;
  /** 各维度的平均 */
  dims?: Record<string, number>;
  /** 交了活的平均用时（分钟，一位小数）、平均上下文用量 */
  minutes?: number;
  used?: number;
}

const mean = (xs: number[]) =>
  xs.length > 0 ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined;
const whole = (x: number | undefined) =>
  x === undefined ? undefined : Math.round(x);

/** 按「agent + 配置 + 任务类型」切开的统计，调用多的在前 */
export function breakdown(calls: readonly RoleCall[]): ConfigStats[] {
  const groups = new Map<string, RoleCall[]>();
  for (const c of calls) {
    const chosen = Object.entries(c.chosen).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    const key = JSON.stringify([c.agent, chosen, c.taskType ?? null]);
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const out: ConfigStats[] = [];
  for (const cs of groups.values()) {
    const first = cs[0];
    if (!first) continue;
    const ended = cs.filter((c) => c.endedAt !== undefined);
    const scores = cs.flatMap((c) => (c.score === undefined ? [] : [c.score]));
    const dims: Record<string, number> = {};
    for (const d of DIMENSIONS) {
      const v = whole(
        mean(cs.flatMap((c) => (c.dims?.[d] === undefined ? [] : [c.dims[d]]))),
      );
      if (v !== undefined) dims[d] = v;
    }
    const minutes = mean(
      ended.map((c) => ((c.endedAt ?? c.startedAt) - c.startedAt) / 60_000),
    );
    const s: ConfigStats = {
      agent: first.agent,
      chosen: first.chosen,
      calls: cs.length,
      done: ended.filter((c) => c.result === "done").length,
      failed: ended.filter((c) => c.result !== "done").length,
      rated: scores.length,
    };
    if (first.taskType !== undefined) s.taskType = first.taskType;
    const average = whole(mean(scores));
    if (average !== undefined) s.average = average;
    const owner = whole(
      mean(
        cs.flatMap((c) => (c.ownerScore === undefined ? [] : [c.ownerScore])),
      ),
    );
    if (owner !== undefined) s.ownerAverage = owner;
    if (Object.keys(dims).length > 0) s.dims = dims;
    if (minutes !== undefined) s.minutes = Math.round(minutes * 10) / 10;
    const used = whole(
      mean(ended.flatMap((c) => (c.used === undefined ? [] : [c.used]))),
    );
    if (used !== undefined) s.used = used;
    out.push(s);
  }
  return out.sort((a, b) => b.calls - a.calls);
}

/** 角色那一份数据（接口 rolesList、推送 roles.changed）：界面照这个读 */
export interface RolesView {
  roles: Role[];
  stats: Record<string, RoleStats>;
  configs: ConfigStats[];
  /** 最近的调用，新的在后 */
  calls: RoleCall[];
}

const roleStats = obj({ calls: int, rated: int, average: opt(int) });
const configStats = obj({
  agent: lit(AGENT_IDS),
  chosen: (v: unknown) => dict(str(500), 50)(v) ?? {},
  taskType: opt(str(100)),
  calls: int,
  done: int,
  failed: int,
  rated: int,
  average: opt(int),
  ownerAverage: opt(int),
  dims: opt(dict(int, 10)),
  minutes: opt(num),
  used: opt(num),
});

export const readRolesView: Shape<RolesView> = (raw) => {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const roles = arr(role, 500)(r.roles);
  if (!roles) return undefined;
  return {
    roles,
    stats: dict(roleStats, 500)(r.stats) ?? {},
    configs: arr(configStats, 5000)(r.configs) ?? [],
    calls: arr(call, 1000)(r.calls) ?? [],
  };
};
