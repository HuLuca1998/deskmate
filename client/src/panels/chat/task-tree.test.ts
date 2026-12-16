import assert from "node:assert/strict";
import { test } from "node:test";
import type { TaskNode } from "../../../../server/src/contract/chat/tree.ts";
import {
  attentionNodes,
  flattenTasks,
  formatRuntime,
  hasTaskOverview,
  isActiveTask,
  nodeBadge,
  nodePlanProgress,
  nodeRuntime,
  type TaskRow,
} from "./task-tree.ts";

const make = (over: Partial<TaskNode> & { id: string }): TaskNode => ({
  agent: "codex",
  title: over.id,
  status: "ready",
  plan: [],
  children: [],
  ...over,
});

test("hasTaskOverview 仅在有下级时为真（只有计划时对话里的计划卡已经讲了）", () => {
  assert.equal(hasTaskOverview(null), false);
  assert.equal(hasTaskOverview(make({ id: "root" })), false);
  assert.equal(hasTaskOverview(make({ id: "root", plan: [{ content: "step 1", status: "pending" }] })), false);
  assert.equal(hasTaskOverview(make({ id: "root", children: [make({ id: "c1" })] })), true);
});

test("nodeBadge 区分等答复、在干、做完、出错、达上限、被停", () => {
  assert.equal(nodeBadge(make({ id: "a", status: "waiting", job: "working" })), "waiting");
  assert.equal(nodeBadge(make({ id: "b", status: "running", job: "working" })), "working");
  assert.equal(nodeBadge(make({ id: "c", status: "ready", job: "done" })), "done");
  assert.equal(nodeBadge(make({ id: "d", status: "ready", job: "failed" })), "failed");
  assert.equal(nodeBadge(make({ id: "e", status: "error" })), "failed");
  assert.equal(nodeBadge(make({ id: "f", status: "ready", job: "exhausted" })), "exhausted");
  assert.equal(nodeBadge(make({ id: "g", status: "ready", job: "stopped" })), "stopped");
});

test("attentionNodes 跨层提取待答复与异常下级并按紧急度排序，排除已归档", () => {
  const root = make({
    id: "root",
    children: [
      make({ id: "done1", job: "done" }),
      make({ id: "fail1", job: "failed" }),
      make({
        id: "work1",
        job: "working",
        children: [make({ id: "wait2", status: "waiting", job: "working" })],
      }),
      make({ id: "arch1", job: "failed", archived: true }),
      make({ id: "stop1", job: "stopped" }),
    ],
  });
  const items = attentionNodes(root);
  assert.deepEqual(
    items.map((x) => [x.node.id, x.badge, x.depth]),
    [
      ["wait2", "waiting", 2],
      ["fail1", "failed", 1],
      ["stop1", "stopped", 1],
    ],
  );
});

test("nodePlanProgress 统计已完成步数", () => {
  const n = make({
    id: "n1",
    plan: [
      { content: "a", status: "completed" },
      { content: "b", status: "in_progress" },
      { content: "c", status: "completed" },
    ],
  });
  assert.deepEqual(nodePlanProgress(n), { done: 2, total: 3 });
});

test("flattenTasks 平铺整棵树、排除验收角色、按层序", () => {
  const root = make({
    id: "root",
    children: [make({ id: "c1", children: [make({ id: "gc1" })] }), make({ id: "rev", reviewer: true })],
  });
  const out: TaskRow[] = [];
  flattenTasks(root, 0, out);
  assert.deepEqual(
    out.map((r) => [r.node.id, r.depth]),
    [
      ["root", 0],
      ["c1", 1],
      ["gc1", 2],
    ],
  );
});

test("isActiveTask：在干/等答复算进行中，做完/出错/归档算已完成", () => {
  assert.equal(isActiveTask(make({ id: "a", status: "running", job: "working" })), true);
  assert.equal(isActiveTask(make({ id: "b", status: "waiting", job: "working" })), true);
  assert.equal(isActiveTask(make({ id: "c", job: "done" })), false);
  assert.equal(isActiveTask(make({ id: "d", job: "failed" })), false);
  assert.equal(isActiveTask(make({ id: "e", job: "working", archived: true })), false);
});

test("formatRuntime：秒内给秒、时内给分、再长给时分，无开始时间回 undefined", () => {
  assert.equal(formatRuntime(undefined, 1000), undefined);
  assert.equal(formatRuntime(1_000_000, 1_045_000), "45s");
  assert.equal(formatRuntime(1_000_000, 1_125_000), "2m");
  assert.equal(formatRuntime(1_000_000, 4_725_000), "1h 2m");
});

test("nodeRuntime：跑着的算到现在，停下的算到最后一次动静，不跟着现在一直涨", () => {
  const now = 10_000_000;
  const started = now - 600_000;
  assert.equal(nodeRuntime(make({ id: "a", status: "running", job: "working", startedAt: started }), now), "10m");
  const done = make({ id: "b", job: "done", startedAt: started, updatedAt: started + 120_000 });
  assert.equal(nodeRuntime(done, now), "2m");
  assert.equal(nodeRuntime(done, now + 3_600_000), "2m", "一小时后再看还是 2m");
  assert.equal(nodeRuntime(make({ id: "c", job: "done", startedAt: started }), now), "10m", "没有动静时间时退回现在");
});
