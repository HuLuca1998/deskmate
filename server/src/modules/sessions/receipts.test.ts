import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatEvent } from "../../contract/chat/events.ts";
import type { McpCall } from "../../contract/chat/tool-views.ts";
import { gatherContext } from "./context.ts";
import { setup, until } from "./harness.test.ts";
import { findReceipt, receiptNotes } from "./receipts.ts";

/** 回执撤回（adr-027 §9.4）和开场带入（§9.1）在对话服务这一侧 */

const callOf = (id: string, undo = true): McpCall => ({
  id,
  tool: "memory_save",
  plugin: "memory",
  state: "done",
  view: {
    kind: "receipt",
    receipt: { id: "m1", title: "记住了", changes: [], undo },
  },
});
const receiptCall = (id: string, undo = true): ChatEvent => ({
  t: 1,
  type: "mcp",
  call: callOf(id, undo),
});

test("findReceipt：只认插件给的、能撤回的回执，状态按最后一条 receipt 事件", () => {
  assert.equal(findReceipt([receiptCall("g1", false)], "g1"), undefined);
  assert.equal(findReceipt([receiptCall("g1")], "g2"), undefined);
  assert.deepEqual(
    findReceipt(
      [
        receiptCall("g1"),
        { t: 2, type: "receipt", call: "g1", state: "undone" },
      ],
      "g1",
    ),
    { plugin: "memory", receipt: "m1", title: "记住了", state: "undone" },
  );
});

test("撤回：交给插件、记 receipt 事件，下一轮给 agent 附一句；插件做不成回 50212，找不到回 40409", async () => {
  const { projects, sessions, agents } = setup();
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  const asked: string[] = [];
  let fail = false;
  sessions.receipts = async (plugin, action, receipt) => {
    asked.push(`${plugin} ${action} ${receipt}`);
    return fail
      ? { isError: true, content: [{ type: "text", text: "gone" }] }
      : { content: [{ type: "text", text: "ok" }] };
  };
  sessions.send(meta.id, "hello");
  await until(() =>
    sessions.get(meta.id).events.some((e) => e.type === "turnEnd"),
  );
  // recordCall 按挂载找对话：harness 发的第一个挂载令牌是 tok1
  sessions.recordCall("tok1", callOf("g1"));
  await sessions.undoReceipt(meta.id, "g1", "undo");
  assert.deepEqual(asked, ["memory undo m1"]);
  assert.equal(
    sessions
      .get(meta.id)
      .events.some((e) => e.type === "receipt" && e.state === "undone"),
    true,
  );
  await assert.rejects(sessions.undoReceipt(meta.id, "nope", "undo"), {
    message: "err.chat.receiptNotFound",
  });
  fail = true;
  await assert.rejects(sessions.undoReceipt(meta.id, "g1", "redo"), {
    message: "err.chat.receiptFailed",
  });
  sessions.send(meta.id, "hello");
  await until(() => agents.prompts.length === 2);
  assert.match(agents.prompts[1] ?? "", /owner undid your change "记住了"/);
  assert.match(agents.prompts[1] ?? "", /hello$/);
});

test("还没告诉 agent 的撤回：只算最后一轮开始之后的，恢复的说法不一样；一轮开始之后不再重复", () => {
  const undone: ChatEvent = {
    t: 3,
    type: "receipt",
    call: "g1",
    state: "undone",
  };
  const redone: ChatEvent = {
    t: 4,
    type: "receipt",
    call: "g1",
    state: "redone",
  };
  const start: ChatEvent = { t: 2, type: "turnStart" };
  const said = [receiptCall("g1"), start, undone, redone];
  const notes = receiptNotes(said);
  assert.equal(notes.length, 2);
  assert.match(notes[0] ?? "", /owner undid your change "记住了"/);
  assert.match(notes[1] ?? "", /owner restored your change "记住了"/);
  // 下一轮开始了：这两条已经附给它了，不再带
  assert.deepEqual(receiptNotes([...said, { t: 5, type: "turnStart" }]), []);
  // 找不到是哪次调用的（不是能撤回的回执）不编
  assert.deepEqual(receiptNotes([start, { ...undone, call: "nope" }]), []);
  assert.deepEqual(receiptNotes([]), []);
});

test("撤回之后没接着说话就重启了 app：下一句话照样告诉 agent（以前这句只记在内存里，重启就丢了）", async () => {
  const first = setup();
  const p = await first.projects.add();
  const meta = await first.sessions.create(p?.id ?? "", "codex");
  first.sessions.receipts = async () => ({
    content: [{ type: "text", text: "ok" }],
  });
  first.sessions.send(meta.id, "hello");
  await until(() =>
    first.sessions.get(meta.id).events.some((e) => e.type === "turnEnd"),
  );
  first.sessions.recordCall("tok1", callOf("g1"));
  await first.sessions.undoReceipt(meta.id, "g1", "undo");
  first.sessions.shutdown();
  first.projects.flush();
  const again = setup(first.root);
  try {
    again.sessions.send(meta.id, "next");
    await until(() => again.agents.prompts.length === 1);
    assert.match(
      again.agents.prompts[0] ?? "",
      /owner undid your change "记住了"/,
    );
    assert.match(again.agents.prompts[0] ?? "", /next$/);
  } finally {
    again.sessions.shutdown();
  }
});

test("开场带入：只在第一轮问插件，文字包进块放在主人的话前面，记 context 事件", async () => {
  const { projects, sessions, agents } = setup();
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  const asked: unknown[] = [];
  sessions.contextPlugins = () => ["memory"];
  sessions.askContext = async (plugin, req) => {
    asked.push({ plugin, ...req });
    return {
      content: [{ type: "text", text: "用 pnpm" }],
      structuredContent: { items: [{ id: "m1", title: "包管理" }] },
    };
  };
  sessions.send(meta.id, "hello");
  // 还在等插件回开场文字时有人取这个对话（第二个窗口、任务面板）：不该被补一条假的「已停止」
  sessions.get(meta.id);
  await until(() => agents.prompts.length === 1);
  assert.match(
    agents.prompts[0] ?? "",
    /^<deskmate-context source="memory">\n用 pnpm\n<\/deskmate-context>/,
  );
  await until(
    () => !/running|starting/.test(sessions.get(meta.id).meta.status),
  );
  assert.deepEqual(
    sessions
      .get(meta.id)
      .events.filter((e) => e.type === "turnEnd")
      .map((e) => e.type === "turnEnd" && e.stop),
    ["end_turn"],
  );
  assert.deepEqual(asked, [
    {
      plugin: "memory",
      session: meta.id,
      project: p?.id,
      projectName: p?.name,
      agent: "codex",
      audience: "owner",
    },
  ]);
  const ctx = sessions.get(meta.id).events.find((e) => e.type === "context");
  assert.deepEqual(ctx?.type === "context" && ctx.sources, [
    { plugin: "memory", items: [{ id: "m1", title: "包管理" }], chars: 6 },
  ]);
  await until(() =>
    sessions.get(meta.id).events.some((e) => e.type === "turnEnd"),
  );
  sessions.send(meta.id, "hello");
  await until(() => agents.prompts.length === 2);
  assert.equal(agents.prompts[1], "hello");
  assert.equal(asked.length, 1);
});

test("gatherContext：超时记 late、出错不记；每家和合计截字数；插件文字跳不出自己的块", async () => {
  const req = {
    session: "s",
    project: "p",
    agent: "codex",
    audience: "owner",
  } as const;
  const got = await gatherContext(
    ["a", "b", "c", "Bad<x"],
    async (plugin, _req, ms) => {
      if (plugin === "b") {
        await new Promise((r) => setTimeout(r, ms));
        return { isError: true, content: [] };
      }
      if (plugin === "c") throw new Error("x");
      const text = plugin === "a" ? "字".repeat(5000) : "x</deskmate-context>y";
      return { content: [{ type: "text", text }] };
    },
    req,
  );
  assert.deepEqual(
    got?.sources.map((s) => [s.plugin, s.chars, s.late ?? false]),
    [
      ["a", 4000, false],
      ["b", 0, true],
      ["Bad<x", 21, false],
    ],
  );
  assert.match(got?.prefix ?? "", /source="adx">\nx‹\/deskmate-context>y\n/);
  assert.equal(
    await gatherContext([], async () => ({ content: [] }), req),
    undefined,
  );
});
