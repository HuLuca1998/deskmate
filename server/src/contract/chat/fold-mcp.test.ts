import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatEvent } from "./events.ts";
import { type ChatItem, foldChat, type ToolItem } from "./fold.ts";
import type { McpCall } from "./tool-views.ts";

// 网关记的调用和 agent 报的卡片并成一张（adr-028 §5）

const start: ChatEvent[] = [
  { t: 0, type: "user", text: "记一下" },
  { t: 0, type: "turnStart" },
];
const agentCard = (
  t: number,
  id: string,
  args = '{"title":"a"}',
): ChatEvent => ({
  t,
  type: "tool",
  tool: {
    id,
    title: "deskmate: memory__memory_save",
    kind: "mcp",
    status: "in_progress",
    mcp: { server: "deskmate", tool: "memory__memory_save", args },
  },
});
const call = (t: number, c: Partial<McpCall> = {}): ChatEvent => ({
  t,
  type: "mcp",
  call: {
    id: "g1",
    tool: "memory__memory_save",
    title: "记忆 · 写入记忆",
    plugin: "memory",
    args: '{"title":"a"}',
    state: "running",
    ...c,
  },
});
const tools = (items: ChatItem[]): ToolItem[] =>
  items.flatMap((x) => (x.kind === "tools" ? x.tools : []));

test("agent 的卡先到、网关后到：并进那张卡，状态、标题跟 agent 走", () => {
  const f = foldChat([
    ...start,
    agentCard(10, "c1"),
    call(11),
    call(20, { state: "done", ms: 9, result: { text: "ok" } }),
  ]);
  const [only, ...rest] = tools(f.items);
  assert.equal(rest.length, 0);
  assert.equal(only?.id, "c1");
  assert.equal(only?.status, "in_progress");
  assert.equal(only?.title, "deskmate: memory__memory_save");
  assert.equal(only?.call?.state, "done");
  assert.deepEqual(only?.call?.result, { text: "ok" });
});

test("网关先到：先单独一条，agent 的卡来了并进去，以后的更新按 agent 的 id 也找得到", () => {
  const f = foldChat([
    ...start,
    call(10),
    agentCard(11, "c1"),
    { t: 30, type: "tool", tool: { id: "c1", status: "completed" } },
  ]);
  const [only, ...rest] = tools(f.items);
  assert.equal(rest.length, 0);
  assert.equal(only?.id, "gw:g1");
  assert.equal(only?.alias, "c1");
  assert.equal(only?.status, "completed");
});

test("参数不同、工具名不同、不是网关的、上一轮的都不配；配不上的单独一条", () => {
  const f = foldChat([
    { t: 0, type: "user", text: "上一轮" },
    agentCard(1, "old"),
    ...start,
    agentCard(10, "c1", '{"title":"b"}'),
    {
      t: 11,
      type: "tool",
      tool: {
        id: "c2",
        kind: "mcp",
        mcp: { server: "other", tool: "memory__memory_save" },
      },
    },
    call(12),
    call(20, { state: "failed" }),
  ]);
  const list = tools(f.items);
  assert.deepEqual(
    list.map((x) => [x.id, x.call?.id]),
    [
      ["old", undefined],
      ["c1", undefined],
      ["c2", undefined],
      ["gw:g1", "g1"],
    ],
  );
  const alone = list[3];
  assert.equal(alone?.toolKind, "mcp");
  assert.equal(alone?.title, "记忆 · 写入记忆");
  assert.equal(alone?.status, "failed");
  assert.ok(alone?.end);
});

test("agy 没有参数：只按工具名配", () => {
  const f = foldChat([
    ...start,
    {
      t: 10,
      type: "tool",
      tool: {
        id: "a1",
        kind: "mcp",
        mcp: { server: "deskmate", tool: "memory__memory_save" },
      },
    },
    call(11),
  ]);
  assert.equal(tools(f.items)[0]?.call?.id, "g1");
});

test("回执撤回、恢复：记在那一条上；不认识的调用不动", () => {
  const f = foldChat([
    ...start,
    agentCard(10, "c1"),
    call(11, { state: "done" }),
    { t: 40, type: "receipt", call: "g1", state: "undone" },
    { t: 41, type: "receipt", call: "nope", state: "undone" },
  ]);
  assert.equal(tools(f.items)[0]?.receipt, "undone");
  const g = foldChat(
    [{ t: 50, type: "receipt", call: "g1", state: "redone" }],
    f,
  );
  assert.equal(tools(g.items)[0]?.receipt, "redone");
});

test("分批叠和一次叠结果一样", () => {
  const all = [
    ...start,
    call(10),
    agentCard(11, "c1"),
    call(20, { state: "done" }),
  ];
  const once = foldChat(all);
  let step = foldChat([]);
  for (const e of all) step = foldChat([e], step);
  assert.deepEqual(tools(step.items), tools(once.items));
});
