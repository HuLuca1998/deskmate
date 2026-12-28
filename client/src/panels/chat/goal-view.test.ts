import assert from "node:assert/strict";
import { test } from "node:test";
import type { Goal } from "../../../../server/src/contract/chat/goal.ts";
import { criteriaStates, goalProgress, goalReasonKey, parseOptionalBudget } from "./goal-view.ts";

const baseGoal = (over: Partial<Goal> = {}): Goal => ({
  session: "s1",
  objective: "Ship billing refactor",
  criteria: [
    { id: "c1", text: "Tests pass", command: "npm test" },
    { id: "c2", text: "No direct table reads" },
    { id: "c3", text: "Docs updated" },
  ],
  status: "active",
  turns: 2,
  startedAt: 1000,
  updatedAt: 2000,
  checks: [],
  evidence: {},
  prints: [],
  rejections: {},
  ...over,
});

test("criteriaStates 与 goalProgress 区分通过、命令失败、验收打回与未完成", () => {
  const g = baseGoal({
    checks: [{ id: "c1", ok: false, tail: "FAIL billing.test.ts" }],
    evidence: { c2: "src/billing/rate.ts", c3: "README.md" },
    review: [
      { id: "c2", pass: true, reason: "verified" },
      { id: "c3", pass: false, reason: "README still mentions old API" },
    ],
    rejections: { c3: 2 },
  });
  const rows = criteriaStates(g);
  assert.deepEqual(
    rows.map((r) => [r.criterion.id, r.status, r.rejections]),
    [
      ["c1", "failed", 0],
      ["c2", "passed", 0],
      ["c3", "rejected", 2],
    ],
  );
  assert.deepEqual(goalProgress(g), { met: 1, total: 3, rejectedCount: 1 });

  const passed = baseGoal({
    checks: [{ id: "c1", ok: true, tail: "ok" }],
    evidence: { c2: "ok", c3: "ok" },
  });
  assert.deepEqual(goalProgress(passed), { met: 3, total: 3, rejectedCount: 0 });
});

test("goalReasonKey 映射已知空转原因", () => {
  assert.equal(goalReasonKey("goal.stalled"), "dispatch:goal.reason.stalled");
  assert.equal(goalReasonKey("goal.oscillating"), "dispatch:goal.reason.oscillating");
  assert.equal(goalReasonKey("goal.rework"), "dispatch:goal.reason.rework");
  assert.equal(goalReasonKey("goal.agentError"), "dispatch:goal.reason.agentError");
  assert.equal(goalReasonKey("goal.interrupted"), "dispatch:goal.reason.interrupted");
  assert.equal(goalReasonKey("unknown"), undefined);
  assert.equal(goalReasonKey(undefined), undefined);
});

test("parseOptionalBudget 解析空串、正整数与非法输入", () => {
  assert.equal(parseOptionalBudget(""), undefined);
  assert.equal(parseOptionalBudget("  "), undefined);
  assert.equal(parseOptionalBudget("20"), 20);
  assert.equal(parseOptionalBudget("0"), null);
  assert.equal(parseOptionalBudget("-5"), null);
  assert.equal(parseOptionalBudget("3.5"), null);
  assert.equal(parseOptionalBudget("abc"), null);
});
