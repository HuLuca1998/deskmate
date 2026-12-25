import assert from "node:assert/strict";
import { test } from "node:test";
import { readChatEvent } from "./events.ts";
import { factsOf, readCursor } from "./facts.ts";

const EVENTS = [
  { type: "user", t: 1, text: `  做\n个 导出 ${"长".repeat(200)}` },
  { type: "turnStart", t: 2 },
  { type: "plan", t: 3, entries: [{ content: "写命令", status: "pending" }] },
  {
    type: "tool",
    t: 4,
    tool: { id: "a", title: "npm test", status: "in_progress" },
  },
  { type: "tool", t: 5, tool: { id: "a", append: "很多输出" } },
  { type: "tool", t: 6, tool: { id: "a", status: "failed", output: "秘密" } },
  {
    type: "tool",
    t: 7,
    tool: {
      id: "m",
      title: "x",
      mcp: { server: "deskmate", tool: "flow_add" },
    },
  },
  {
    type: "ask",
    t: 8,
    id: "q",
    ask: {
      kind: "permission",
      title: "写入下载",
      options: [
        { id: "o1", name: "允许一次", kind: "allow_once" },
        { id: "o2", name: "拒绝", kind: "reject_once" },
      ],
    },
  },
  {
    type: "answer",
    t: 9,
    id: "q",
    state: "answered",
    answer: { kind: "permission", optionId: "o1" },
  },
  { type: "text", t: 10, text: "正文不给" },
  { type: "turnEnd", t: 11, stop: "end_turn" },
].flatMap((e) => readChatEvent(e) ?? []);

test("该有的都有，输出、正文不带，光吐输出的更新不算新事", () => {
  assert.equal(EVENTS.length, 11);
  const facts = factsOf("s", EVENTS);
  assert.deepEqual(
    facts.map((f) => f.kind),
    [
      "said",
      "started",
      "plan",
      "tool",
      "tool",
      "tool",
      "asked",
      "answered",
      "stopped",
    ],
  );
  const said = facts[0];
  assert.ok(said?.kind === "said" && said.title.startsWith("做 个 导出 长"));
  assert.equal(said.title.length, 120);
  assert.deepEqual(facts[4], {
    t: 6,
    session: "s",
    kind: "tool",
    id: "a",
    state: "failed",
  });
  assert.ok(facts[5]?.kind === "tool" && facts[5].title === "flow_add");
  assert.deepEqual(facts[7], {
    t: 9,
    session: "s",
    kind: "answered",
    id: "q",
    state: "answered",
    choice: "允许一次",
  });
  assert.ok(!JSON.stringify(facts).includes("秘密"));
  assert.ok(!JSON.stringify(facts).includes("正文不给"));
});

test("从中间接着取：答复仍找得到前面那张卡", () => {
  const rest = factsOf("s", EVENTS, 8);
  assert.deepEqual(
    rest.map((f) => f.kind),
    ["answered", "stopped"],
  );
  assert.ok(rest[0]?.kind === "answered" && rest[0].choice === "允许一次");
});

test("cursor 当 unknown 查", () => {
  assert.deepEqual(readCursor({ a: 1, b: -1, c: 1.5, d: "2" }), { a: 1 });
  assert.deepEqual(readCursor([1]), {});
  assert.deepEqual(readCursor(null), {});
});
