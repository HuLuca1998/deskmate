import assert from "node:assert/strict";
import { test } from "node:test";
import { dispatchView } from "./view.ts";

test("派遣视图：start 带角色/任务/子会话 id；rate 的分取维度均值；goal 识别；认不出的不画", () => {
  assert.deepEqual(
    dispatchView(
      "agents__start",
      { role: "tester", task: "写用例" },
      { id: "s1" },
    ),
    {
      kind: "dispatch",
      dispatch: {
        action: "start",
        session: "s1",
        role: "tester",
        text: "写用例",
      },
    },
  );

  const rated = dispatchView(
    "agents__rate",
    {
      id: "s1",
      dimensions: { correct: 100, complete: 90, on_brief: 80, efficient: 70 },
      reason: "不错",
    },
    {},
  );
  assert.ok(rated && rated.kind === "dispatch");
  assert.equal(rated.dispatch.action, "rate");
  assert.equal(rated.dispatch.session, "s1");
  assert.equal(rated.dispatch.score, 85);
  assert.equal(rated.dispatch.text, "不错");

  const goal = dispatchView("goal__claim", {}, {});
  assert.ok(goal && goal.kind === "dispatch");
  assert.equal(goal.dispatch.action, "goal");

  // 显式给的总分优先于维度均值
  assert.equal(
    (
      dispatchView("agents__rate", { id: "s", score: 42 }, {}) as {
        dispatch: { score?: number };
      }
    ).dispatch.score,
    42,
  );

  // 不是派遣工具：不画派遣卡片
  assert.equal(dispatchView("files__search", { q: "x" }, {}), undefined);
});
