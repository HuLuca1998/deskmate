import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatEvent } from "./events.ts";
import { foldChat, pendingAsks } from "./fold.ts";

const run: ChatEvent[] = [
  { t: 0, type: "user", text: "列一下文件" },
  { t: 0, type: "turnStart" },
  { t: 100, type: "thought", text: "先看" },
  { t: 200, type: "thought", text: "目录" },
  {
    t: 1000,
    type: "plan",
    entries: [{ content: "看目录", status: "in_progress" }],
  },
  {
    t: 1100,
    type: "tool",
    tool: {
      id: "c1",
      title: "ls",
      kind: "execute",
      status: "in_progress",
      input: "ls",
    },
  },
  { t: 1200, type: "tool", tool: { id: "c1", append: "a.txt\n" } },
  {
    t: 1300,
    type: "tool",
    tool: { id: "c1", append: "b.txt\n", status: "completed", exit: 0 },
  },
  {
    t: 1400,
    type: "plan",
    entries: [{ content: "看目录", status: "completed" }],
  },
  { t: 1500, type: "text", text: "有两个" },
  { t: 1600, type: "text", text: "文件。" },
  { t: 2000, type: "turnEnd", stop: "end_turn" },
];

test("连着的思考、正文拼成一段，思考被别的事打断就记下结束时间", () => {
  const f = foldChat(run);
  const kinds = f.items.map((i) => i.kind);
  assert.deepEqual(kinds, ["user", "thought", "plan", "tool", "text", "turn"]);
  const thought = f.items[1];
  assert.equal(thought?.kind === "thought" && thought.text, "先看目录");
  assert.equal(thought?.kind === "thought" && thought.end, 1000);
  const text = f.items[4];
  assert.equal(text?.kind === "text" && text.text, "有两个文件。");
});

test("同一个工具调用并成一张卡：输出接上、结束时间、退出码", () => {
  const tool = foldChat(run).items[3];
  assert.ok(tool?.kind === "tool");
  assert.equal(tool.output, "a.txt\nb.txt\n");
  assert.equal(tool.status, "completed");
  assert.equal(tool.exit, 0);
  assert.equal(tool.start, 1100);
  assert.equal(tool.end, 1300);
  assert.equal(tool.input, "ls");
});

test("一轮里的计划清单原地更新，下一轮另起一张", () => {
  const f = foldChat(run);
  const plans = f.items.filter((i) => i.kind === "plan");
  assert.equal(plans.length, 1);
  assert.equal(
    plans[0]?.kind === "plan" && plans[0].entries[0]?.status,
    "completed",
  );
  const next = foldChat(
    [
      { t: 3000, type: "turnStart" },
      {
        t: 3100,
        type: "plan",
        entries: [{ content: "新的", status: "pending" }],
      },
    ],
    f,
  );
  assert.equal(next.items.filter((i) => i.kind === "plan").length, 2);
});

test("一轮的开始结束：running 和用时", () => {
  const mid = foldChat(run.slice(0, 5));
  assert.equal(mid.running, true);
  assert.equal(mid.turnStart, 0);
  const done = foldChat(run);
  assert.equal(done.running, false);
  const turn = done.items.at(-1);
  assert.deepEqual(turn?.kind === "turn" && [turn.start, turn.end, turn.stop], [
    0,
    2000,
    "end_turn",
  ]);
});

test("提问卡片原地改状态，pendingAsks 只回没答的", () => {
  const f = foldChat([
    {
      t: 0,
      type: "ask",
      id: "q1",
      ask: {
        kind: "permission",
        title: "rm",
        options: [{ id: "ok", name: "OK", kind: "allow_once" }],
      },
    },
    {
      t: 1,
      type: "ask",
      id: "q2",
      ask: { kind: "form", message: "?", schema: {} },
    },
    {
      t: 2,
      type: "answer",
      id: "q1",
      state: "answered",
      answer: { kind: "permission", optionId: "ok" },
    },
  ]);
  assert.equal(f.items.length, 2);
  const q1 = f.items[0];
  assert.equal(q1?.kind === "ask" && q1.state, "answered");
  assert.deepEqual(q1?.kind === "ask" && q1.answer, {
    kind: "permission",
    optionId: "ok",
  });
  assert.deepEqual(
    pendingAsks(f).map((a) => a.id),
    ["q2"],
  );
});

test("分批叠和一次叠结果一样，没变的条目原样复用", () => {
  const whole = foldChat(run);
  let acc = foldChat([]);
  const snapshots = [];
  for (const e of run) {
    acc = foldChat([e], acc);
    snapshots.push(acc);
  }
  assert.deepEqual(acc.items, whole.items);
  assert.equal(acc.count, run.length);
  // 第 7 条之后用户那条一直没变：同一个对象
  assert.equal(snapshots[6]?.items[0], snapshots[11]?.items[0]);
});

test("超长输出只留尾巴", () => {
  const big = "x".repeat(70_000);
  const f = foldChat([
    { t: 0, type: "tool", tool: { id: "c", append: big } },
    { t: 1, type: "tool", tool: { id: "c", append: "END" } },
  ]);
  const tool = f.items[0];
  assert.ok(tool?.kind === "tool");
  assert.ok(tool.output.length <= 64_000);
  assert.ok(tool.output.endsWith("END"));
});
