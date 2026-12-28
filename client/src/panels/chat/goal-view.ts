import {
  type CheckResult,
  type Criterion,
  type Goal,
  rejected,
  unmet,
  type Verdict,
} from "../../../../server/src/contract/chat/goal.ts";

/**
 * 主对话目标的纯逻辑（adr-026 §3.14）：每条完成标准的状态汇总、预算输入解析、空转原因映射。
 */

type CriterionStatus = "passed" | "failed" | "rejected" | "pending";

export interface CriterionRowState {
  criterion: Criterion;
  status: CriterionStatus;
  check?: CheckResult;
  evidence?: string;
  verdict?: Verdict;
  rejections: number;
}

/** 根据 unmet() 与 rejected() 计算每条完成标准的展示状态 */
export function criteriaStates(goal: Goal): CriterionRowState[] {
  const unmetIds = new Set(unmet(goal).map((c) => c.id));
  const rejectedMap = new Map(rejected(goal).map((v) => [v.id, v]));
  const reviewMap = new Map((goal.review ?? []).map((v) => [v.id, v]));
  const checkMap = new Map(goal.checks.map((k) => [k.id, k]));

  return goal.criteria.map((criterion) => {
    const check = checkMap.get(criterion.id);
    const evidence = goal.evidence[criterion.id]?.trim() || undefined;
    const verdict = reviewMap.get(criterion.id);
    const rej = rejectedMap.get(criterion.id);
    const rejections = goal.rejections[criterion.id] ?? 0;

    let status: CriterionStatus;
    if (rej) status = "rejected";
    else if (!unmetIds.has(criterion.id)) status = "passed";
    else if (criterion.command !== undefined && check?.ok === false) status = "failed";
    else status = "pending";

    return { criterion, status, check, evidence, verdict, rejections };
  });
}

/** 汇总已满足与总标准数 */
export function goalProgress(goal: Goal): { met: number; total: number; rejectedCount: number } {
  const states = criteriaStates(goal);
  const met = states.filter((s) => s.status === "passed").length;
  const rejectedCount = states.filter((s) => s.status === "rejected").length;
  return { met, total: states.length, rejectedCount };
}

/** 空转停下原因（goal.reason）映射为词条键；未知键回 undefined（界面退回展示原值） */
const REASON_KEYS: Record<string, string> = {
  "goal.stalled": "dispatch:goal.reason.stalled",
  "goal.oscillating": "dispatch:goal.reason.oscillating",
  "goal.rework": "dispatch:goal.reason.rework",
  "goal.agentError": "dispatch:goal.reason.agentError",
  "goal.interrupted": "dispatch:goal.reason.interrupted",
};

export const goalReasonKey = (reason: string | undefined): string | undefined =>
  reason ? REASON_KEYS[reason] : undefined;

/** 解析可选预算正整数：空串回 undefined；合法正整数回数字；非法回 null */
export function parseOptionalBudget(raw: string): number | undefined | null {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n) || n <= 0 || n > 100_000) return null;
  return n;
}
