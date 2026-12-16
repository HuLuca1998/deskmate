import assert from "node:assert/strict";
import { test } from "node:test";
import {
  dispatchActionOf,
  dispatchData,
  dispatchOf,
  isProminent,
} from "./dispatch-view.ts";

test("认工具：按全名认，前缀撞上的、原型上的键都不算", () => {
  assert.equal(dispatchActionOf("agents__start"), "start");
  assert.equal(dispatchActionOf("agents__send"), "message");
  assert.equal(dispatchActionOf("agents__plan"), "report");
  assert.equal(dispatchActionOf("goal__claim"), "goal");
  assert.equal(
    dispatchActionOf("goal__notes"),
    undefined,
    "插件 id 叫 goal 也不误认",
  );
  assert.equal(dispatchActionOf("agents__"), undefined);
  assert.equal(dispatchActionOf("constructor"), undefined);
  assert.equal(dispatchActionOf("memo__save"), undefined);
});

test("start：角色、任务书从入参取，下级 id 从结果取；任务书太长截开头", () => {
  assert.deepEqual(
    dispatchOf(
      "agents__start",
      { role: "tester", task: "写用例" },
      { id: "s1" },
    ),
    {
      action: "start",
      session: "s1",
      role: "tester",
      text: "写用例",
    },
  );
  const long = dispatchOf("agents__start", {
    role: "r",
    task: "x".repeat(900),
  });
  assert.equal(long?.text?.length, 300);
  assert.ok(long?.text?.endsWith("…"));
  assert.equal(long?.session, undefined, "还没结果时没有下级 id，卡片照样能画");
});

test("wait：等回来的每个下级一条，带结果和它最后说的话；超时没东西就没有条目", () => {
  const d = dispatchOf(
    "agents__wait",
    {},
    {
      events: [
        {
          from: "c1",
          type: "finished",
          result: "done",
          role: "tester",
          report: "11 字符漏了",
        },
        { from: "c2", type: "needs_decision", title: "rm b.txt" },
        "坏的一条",
      ],
    },
  );
  assert.deepEqual(d?.items, [
    { session: "c1", role: "tester", status: "done", text: "11 字符漏了" },
    { session: "c2", status: "needs_decision", text: "rm b.txt" },
  ]);
  assert.deepEqual(
    dispatchOf("agents__wait", {}, { events: [], note: "Nothing yet." })?.items,
    [],
  );
});

test("peek：下级 id、角色、状态、最近说的话都从结果取", () => {
  assert.deepEqual(
    dispatchOf(
      "agents__peek",
      { id: "c1" },
      {
        id: "c1",
        role: "dev",
        agent: "agy",
        job: "working",
        latest: "在跑测试",
      },
    ),
    {
      action: "peek",
      session: "c1",
      role: "dev",
      agent: "agy",
      status: "working",
      text: "在跑测试",
    },
  );
});

test("rate：给了总分用总分，没给取四维均值，越界夹到 0–100", () => {
  assert.equal(
    dispatchOf("agents__rate", {
      id: "s",
      dimensions: { correct: 100, complete: 90, on_brief: 80, efficient: 70 },
    })?.score,
    85,
  );
  assert.equal(
    dispatchOf("agents__rate", {
      id: "s",
      score: 42,
      dimensions: { correct: 0 },
    })?.score,
    42,
  );
  assert.equal(dispatchOf("agents__rate", { id: "s", score: 150 })?.score, 100);
  assert.equal(dispatchOf("agents__rate", { id: "s" })?.score, undefined);
});

test("role_new 的名字当角色；不是派遣工具回 undefined", () => {
  assert.equal(
    dispatchOf("agents__role_new", { name: "Test writer", agent: "codex" })
      ?.role,
    "Test writer",
  );
  assert.equal(dispatchOf("memo__save", {}), undefined);
});

test("卡片数据：动作不认识整份不收；可选字段坏了只丢那一项；条目里坏的丢掉", () => {
  assert.equal(dispatchData({ action: "nope" }), undefined);
  assert.deepEqual(
    dispatchData({ action: "start", session: 3, role: "x".repeat(81) }),
    { action: "start" },
  );
  assert.deepEqual(
    dispatchData({ action: "wait", items: [{ session: "a" }, { session: 1 }] })
      ?.items,
    [{ session: "a" }],
  );
});

test("哪些动作单独露出：涉及某个下级的露出，列角色、报计划这类收进工具组", () => {
  for (const a of [
    "start",
    "wait",
    "rate",
    "message",
    "answer",
    "stop",
    "pause",
  ] as const)
    assert.equal(isProminent(a), true, a);
  for (const a of [
    "list",
    "roles",
    "role_new",
    "report",
    "peek",
    "goal",
  ] as const)
    assert.equal(isProminent(a), false, a);
});
