import assert from "node:assert/strict";
import { test } from "node:test";
import { readRolesView } from "../../contract/chat/roles.ts";
import {
  placeChildren,
  progressOf,
  readTaskNode,
  type TaskNode,
} from "../../contract/chat/tree.ts";
import { tree } from "./dispatch-harness.test.ts";
import { until } from "./harness.test.ts";
import { taskTree } from "./tree-view.ts";

/** 任务面板的数据（adr-026 §3.11）：整棵树、每个节点最近报的计划、进度合计、下级挂到上级的哪一步 */

const node = (o: Partial<TaskNode> & { id: string }): TaskNode => ({
  agent: "codex",
  title: "",
  status: "ready",
  plan: [],
  children: [],
  ...o,
});

test("任务树：给哪一层的 id 都回整棵；节点带角色、结果、挂在哪一步、最近报的计划、最后说的话；验收角色标出来", async () => {
  const t = await tree();
  await t.call(t.lead, "plan", {
    steps: [
      { text: "survey", status: "completed" },
      { text: "build", status: "in_progress" },
    ],
  });
  const waiting = t.call(t.lead, "wait", { timeout_s: 5 });
  const a = String(
    (
      await t.call(t.lead, "start", {
        role: "worker",
        task: "TASK:echo a",
        step: "build",
      })
    ).id,
  );
  await waiting;
  const b = await t.start(a, "TASK:hold b");
  await t.holding("b");
  await t.call(b, "plan", { steps: [{ text: "old", status: "pending" }] });
  await t.call(b, "plan", { steps: [{ text: "new", status: "pending" }] });
  await t.dispatch.review(t.lead, "TASK:echo v");

  const top = taskTree(t.sessions, b);
  assert.equal(top.id, t.lead);
  assert.equal(top.role, undefined);
  assert.deepEqual(
    top.plan.map((e) => e.status),
    ["completed", "in_progress"],
  );
  assert.deepEqual(
    top.children.map((c) => [
      c.id,
      c.role,
      c.job,
      c.step,
      c.reviewer,
      c.archived,
    ]),
    [
      [a, "worker", "done", "build", undefined, undefined],
      [top.children[1]?.id, "~reviewer", "done", undefined, true, true],
    ],
  );
  assert.equal(top.children[0]?.latest, "done a");
  assert.equal(top.children[0]?.title, "TASK:echo a");
  const leaf = top.children[0]?.children[0];
  assert.equal(leaf?.id, b);
  assert.equal(leaf?.job, "working");
  assert.deepEqual(leaf?.plan, [{ content: "new", status: "pending" }]);
  // 过一遍接口那一端的读法：形状对得上，一项不丢
  assert.deepEqual(readTaskNode(JSON.parse(JSON.stringify(top))), top);
  assert.throws(() => taskTree(t.sessions, "nope"));
  t.agents.release("b");
  await until(() => (t.sessions.busy(b) ? undefined : true));
  t.sessions.shutdown();
});

test("读任务树：坏的节点连它下面的一起丢，别的照留；根坏了整棵不认；层数有上限", () => {
  const good = node({ id: "a" });
  const read = readTaskNode({
    ...node({ id: "r" }),
    children: [good, { id: "bad", agent: "nobody" }, "junk"],
  });
  assert.deepEqual(read?.children, [good]);
  assert.equal(readTaskNode({ id: "x" }), undefined);
  let deep: TaskNode = node({ id: "leaf" });
  for (let i = 0; i < 9; i++) deep = node({ id: `n${i}`, children: [deep] });
  let depth = 0;
  for (let at = readTaskNode(deep); at; at = at.children[0]) depth++;
  assert.equal(depth, 7);
});

test("进度合计：计划步数算整棵的；下级按在干、做完、出问题分开数；主对话和验收角色不算下级", () => {
  const p = progressOf(
    node({
      id: "r",
      job: "working",
      plan: [
        { content: "a", status: "completed" },
        { content: "b", status: "in_progress" },
        { content: "c", status: "pending" },
      ],
      children: [
        node({
          id: "1",
          job: "working",
          plan: [{ content: "x", status: "completed" }],
          children: [
            node({ id: "2", job: "failed" }),
            node({ id: "3", job: "done" }),
          ],
        }),
        node({ id: "4", job: "exhausted" }),
        node({ id: "5", job: "done" }),
        node({ id: "6" }),
        node({
          id: "v",
          job: "done",
          reviewer: true,
          plan: [{ content: "z", status: "completed" }],
        }),
      ],
    }),
  );
  assert.deepEqual(p, {
    done: 2,
    doing: 1,
    total: 4,
    working: 1,
    finished: 2,
    troubled: 2,
  });
});

test("下级挂到上级计划的哪一步：字面一样（不分大小写、首尾空白）就挂在那一步，对不上的、没写的放最后", () => {
  const kid = (id: string, step?: string) =>
    node({ id, ...(step === undefined ? {} : { step }) });
  const placed = placeChildren(
    node({
      id: "r",
      plan: [
        { content: "Survey the code", status: "completed" },
        { content: "Build", status: "pending" },
      ],
      children: [
        kid("a", " build "),
        kid("b", "gone step"),
        kid("c"),
        kid("d", "Build"),
      ],
    }),
  );
  assert.deepEqual(
    placed.steps.map((s) => s.map((n) => n.id)),
    [[], ["a", "d"]],
  );
  assert.deepEqual(
    placed.loose.map((n) => n.id),
    ["b", "c"],
  );
});

test("读角色那一份数据：角色清单坏了整份不认；统计、调用坏的一项丢掉不连累别的", () => {
  const role = {
    code: "worker",
    name: "W",
    agent: "codex",
    chosen: {},
    scenes: [],
    intro: "",
    by: "owner",
    createdAt: 1,
    updatedAt: 1,
  };
  const call = {
    id: "c",
    role: "worker",
    agent: "codex",
    chosen: {},
    parent: "p",
    startedAt: 1,
  };
  const cfg = {
    agent: "codex",
    chosen: {},
    calls: 1,
    done: 1,
    failed: 0,
    rated: 0,
  };
  const view = readRolesView({
    roles: [role, { code: "BAD" }],
    stats: { worker: { calls: 2, rated: 1, average: 80 } },
    configs: [cfg, { agent: "nobody" }],
    calls: [call, { id: 1 }],
  });
  assert.deepEqual(view, {
    roles: [role],
    stats: { worker: { calls: 2, rated: 1, average: 80 } },
    configs: [cfg],
    calls: [call],
  });
  assert.equal(readRolesView({ roles: "x" }), undefined);
  assert.equal(readRolesView(null), undefined);
});
