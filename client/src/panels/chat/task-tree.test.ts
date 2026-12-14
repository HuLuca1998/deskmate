import assert from "node:assert/strict";
import { test } from "node:test";
import type { TaskNode } from "../../../../server/src/contract/chat/tree.ts";
import { attentionNodes, hasTaskOverview, nodeBadge, nodePlanProgress } from "./task-tree.ts";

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
