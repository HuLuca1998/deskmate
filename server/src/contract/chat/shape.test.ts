import assert from "node:assert/strict";
import { test } from "node:test";
import { readAskAnswer, readChatEvent, readChatEvents } from "./events.ts";
import {
  arr,
  bool,
  dict,
  int,
  lit,
  nullable,
  num,
  obj,
  opt,
  str,
  tagged,
} from "./shape.ts";
import {
  readEnvironment,
  readSessionEventsPush,
  readSessionMeta,
} from "./views.ts";

test("积木：类型、长度、范围不对的回 undefined", () => {
  assert.equal(str(3)("abc"), "abc");
  assert.equal(str(3)("abcd"), undefined);
  assert.equal(str()(1), undefined);
  assert.equal(num(Number.NaN), undefined);
  assert.equal(num(Number.POSITIVE_INFINITY), undefined);
  assert.equal(num(1.5), 1.5);
  assert.equal(int(1.5), undefined);
  assert.equal(int(2), 2);
  assert.equal(bool("true"), undefined);
  assert.equal(bool(false), false);
  assert.equal(lit(["a", "b"] as const)("c"), undefined);
  assert.equal(lit(["a", "b"] as const)("b"), "b");
  assert.equal(nullable(num)(null), null);
  assert.equal(nullable(num)(undefined), undefined);
});

test("列表：坏的一项丢掉；strict 时整张不认；太长整张不认", () => {
  assert.deepEqual(arr(num)([1, "x", 2]), [1, 2]);
  assert.equal(arr(num, 10, true)([1, "x"]), undefined);
  assert.equal(arr(num, 2)([1, 2, 3]), undefined);
  assert.equal(arr(num)("nope"), undefined);
});

test("键值表：值坏了、键太多、键太长都整张不认", () => {
  assert.deepEqual(dict(num)({ a: 1 }), { a: 1 });
  assert.equal(dict(num)({ a: "1" }), undefined);
  assert.equal(dict(num, 1)({ a: 1, b: 2 }), undefined);
  assert.equal(dict(num)({ ["k".repeat(201)]: 1 }), undefined);
  assert.equal(dict(num)([1]), undefined);
});

test("对象：必填缺了不认；可选的坏了只丢这一项；没声明的键不留", () => {
  const s = obj({ a: num, b: opt(str(2)) });
  assert.deepEqual(s({ a: 1, b: "ok", c: 9 }), { a: 1, b: "ok" });
  assert.deepEqual(s({ a: 1, b: "too long" }), { a: 1 });
  assert.equal(s({ b: "ok" }), undefined);
  assert.equal(s(null), undefined);
  assert.equal(s([]), undefined);
});

test("分种：认识的标签按各自的形状读，不认识的、原型链上的不认", () => {
  const s = tagged("type", { a: obj({ n: num }), b: obj({}) });
  assert.deepEqual(s({ type: "a", n: 1, x: 2 }), { type: "a", n: 1 });
  assert.deepEqual(s({ type: "b" }), { type: "b" });
  assert.equal(s({ type: "a" }), undefined);
  assert.equal(s({ type: "toString" }), undefined);
  assert.equal(s({ type: "c" }), undefined);
});

test("事件：各种都认，超长、坏形状的不认", () => {
  const ok: unknown[] = [
    { t: 1, type: "user", text: "hi" },
    {
      t: 1,
      type: "tool",
      tool: {
        id: "a",
        kind: "execute",
        exit: 0,
        diffs: [{ path: "p", old: null, new: "x" }],
      },
    },
    { t: 1, type: "plan", entries: [{ content: "c", status: "pending" }] },
    {
      t: 1,
      type: "ask",
      id: "q",
      ask: {
        kind: "permission",
        title: "rm",
        options: [{ id: "o", name: "OK", kind: "allow_once" }],
      },
    },
    {
      t: 1,
      type: "answer",
      id: "q",
      state: "answered",
      answer: { kind: "permission", optionId: "o" },
    },
    { t: 1, type: "turnEnd", stop: "end_turn" },
    { t: 1, type: "error", key: "err.x" },
  ];
  for (const e of ok) assert.deepEqual(readChatEvent(e), e);
  const bad: unknown[] = [
    { type: "user", text: "no t" },
    { t: 1, type: "user", text: "x".repeat(200_001) },
    { t: 1, type: "tool", tool: { kind: "execute" } },
    { t: 1, type: "plan", entries: [{ content: "c", status: "weird" }] },
    {
      t: 1,
      type: "ask",
      id: "q",
      ask: { kind: "permission", title: "rm", options: [{ id: "o" }] },
    },
    {
      t: 1,
      type: "ask",
      id: "q",
      ask: { kind: "form", message: "m", schema: [] },
    },
    { t: 1, type: "answer", id: "q", state: "lost" },
    { t: 1, type: "mystery" },
  ];
  for (const e of bad)
    assert.equal(readChatEvent(e), undefined, JSON.stringify(e).slice(0, 80));
  // 工具更新里坏的可选项只丢那一项：退出码不是整数
  assert.deepEqual(
    readChatEvent({ t: 1, type: "tool", tool: { id: "a", exit: 1.5 } }),
    {
      t: 1,
      type: "tool",
      tool: { id: "a" },
    },
  );
  assert.equal(readChatEvents([ok[0], bad[0], ok[5]]).length, 2);
  assert.deepEqual(readChatEvents("nope"), []);
});

test("主人的答复：表单的值只认字符串、数、布尔、字符串列表", () => {
  const good = {
    kind: "form",
    action: "accept",
    content: { a: "x", b: 2, c: true, d: ["m"] },
  };
  assert.deepEqual(readAskAnswer(good), good);
  assert.deepEqual(
    readAskAnswer({ kind: "form", action: "accept", content: { a: { x: 1 } } }),
    {
      kind: "form",
      action: "accept",
    },
  );
  assert.equal(readAskAnswer({ kind: "form", action: "maybe" }), undefined);
  assert.equal(readAskAnswer({ kind: "permission" }), undefined);
});

test("推送：一批里有一条坏的整批不认；视图的可选项缺了照收", () => {
  const e = { t: 1, type: "text", text: "a" };
  assert.deepEqual(
    readSessionEventsPush({ sessionId: "s", from: 0, events: [e] })?.events,
    [e],
  );
  assert.equal(
    readSessionEventsPush({ sessionId: "s", from: 0, events: [e, { t: 1 }] }),
    undefined,
  );
  const meta = {
    id: "s",
    projectId: "p",
    agent: "codex",
    title: "",
    createdAt: 1,
    updatedAt: 2,
    status: "ready",
    config: [
      {
        id: "m",
        name: "Model",
        value: "a",
        choices: [{ value: "a", name: "A" }, { bad: 1 }],
      },
    ],
  };
  assert.deepEqual(readSessionMeta(meta)?.config[0]?.choices, [
    { value: "a", name: "A" },
  ]);
  assert.equal(readSessionMeta({ ...meta, agent: "claude" }), undefined);
  assert.equal(
    readSessionMeta({ ...meta, archivedAt: 9 })?.archivedAt,
    9,
    "归档时间带得过来",
  );
  const bad = readSessionMeta({ ...meta, archivedAt: "x" });
  assert.equal(bad?.archivedAt, undefined, "归档时间不是数字就当没归档");
  assert.equal(bad?.id, "s", "别的照读");
  const env = readEnvironment({
    host: "h",
    project: { name: "n", path: "/p" },
    instructions: ["AGENTS.md", 3],
    agent: { id: "codex", name: "Codex" },
    config: [],
    mcpTools: 0,
  });
  assert.deepEqual(env?.instructions, ["AGENTS.md"]);
  assert.equal(env?.git, undefined);
});

test("正文、思考读回时留着消息 id；不是字符串的 id 丢掉、那条照留", () => {
  assert.deepEqual(
    readChatEvent({ t: 1, type: "text", text: "a", msg: "m1" }),
    {
      t: 1,
      type: "text",
      text: "a",
      msg: "m1",
    },
  );
  assert.deepEqual(
    readChatEvent({ t: 1, type: "thought", text: "a", msg: 3 }),
    {
      t: 1,
      type: "thought",
      text: "a",
    },
  );
});
