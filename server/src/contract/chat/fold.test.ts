import assert from "node:assert/strict";
import { test } from "node:test";
import { allBlocks } from "./blocks.ts";
import type { ChatEvent } from "./events.ts";
import { applyPush, type ChatItem, EMPTY_FOLD, foldChat } from "./fold.ts";

const tool = (t: number, id: string, rest: object = {}): ChatEvent => ({
  t,
  type: "tool",
  tool: { id, ...rest },
});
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
  tool(1100, "c1", {
    title: "ls",
    kind: "execute",
    status: "in_progress",
    input: "ls",
  }),
  tool(1200, "c1", { append: "a.txt\n" }),
  tool(1250, "c2", {
    title: "cat a.txt",
    kind: "execute",
    status: "in_progress",
  }),
  tool(1300, "c1", { append: "b.txt\n", status: "completed", exit: 0 }),
  {
    t: 1400,
    type: "plan",
    entries: [{ content: "看目录", status: "completed" }],
  },
  { t: 1500, type: "text", text: "有两个" },
  { t: 1600, type: "text", text: "文件。" },
  { t: 2000, type: "turnEnd", stop: "end_turn" },
];
const tools = (i: ChatItem | undefined) => (i?.kind === "tools" ? i.tools : []);

test("连着的思考、正文拼成一段；思考被别的事打断记下结束时间；正常结束不占一条", () => {
  const f = foldChat(run);
  assert.deepEqual(
    f.items.map((i) => i.kind),
    ["user", "thought", "plan", "tools", "text"],
  );
  const [, thought, , , text] = f.items;
  assert.equal(thought?.kind === "thought" && thought.text, "先看目录");
  assert.equal(thought?.kind === "thought" && thought.end, 1000);
  assert.deepEqual(text?.kind === "text" && allBlocks(text.blocks), [
    "有两个文件。",
  ]);
  assert.equal(f.running, false);
  assert.equal(f.count, run.length);
  // 条目的名字是开它的那个事件的序号，后来接上的不改名（界面按名字认行）
  assert.deepEqual(
    f.items.map((i) => i.key),
    ["e1", "e3", "e5", "e6", "e11"],
  );
});

test("连着的工具调用从一开始就在同一条里，更新按 id 并进去、位置不变", () => {
  const f = foldChat(run);
  const [c1, c2] = tools(f.items[3]);
  assert.equal(tools(f.items[3]).length, 2);
  assert.deepEqual(
    [c1?.output, c1?.status, c1?.exit, c1?.start, c1?.end, c1?.input],
    ["a.txt\nb.txt\n", "completed", 0, 1100, 1300, "ls"],
  );
  assert.deepEqual(
    [c2?.title, c2?.status, c2?.end],
    ["cat a.txt", "in_progress", 2000],
    "agent 没报完，这一轮结束时记下结束时间",
  );
  // 只到 c2 出现时：两条已经在一组里；之后 c1 跑完不会让它们挪位置
  const mid = foldChat(run.slice(0, 8));
  assert.equal(tools(mid.items[3]).length, 2);
  assert.equal(mid.items[3]?.key, f.items[3]?.key);
});

test("工具调用被正文、提问隔开就另起一组；隔开后同一个 id 的更新仍回到原来那组", () => {
  const f = foldChat([
    tool(0, "a", { title: "A" }),
    { t: 1, type: "text", text: "中间" },
    tool(2, "b", { title: "B" }),
    tool(3, "a", { status: "failed" }),
  ]);
  assert.deepEqual(
    f.items.map((i) => i.kind),
    ["tools", "text", "tools"],
  );
  assert.equal(tools(f.items[0])[0]?.status, "failed");
  assert.equal(tools(f.items[2])[0]?.title, "B");
});

test("计划清单一轮只有一张，后来的整个换掉；新的一轮另起一张", () => {
  const f = foldChat([
    ...run,
    { t: 3000, type: "turnStart" },
    {
      t: 3100,
      type: "plan",
      entries: [{ content: "第二轮", status: "pending" }],
    },
  ]);
  const plans = f.items.filter((i) => i.kind === "plan");
  assert.equal(plans.length, 2);
  assert.equal(
    plans[0]?.kind === "plan" && plans[0].entries[0]?.status,
    "completed",
  );
  assert.equal(f.running, true);
  assert.equal(f.turnStart, 3000);
});

test("没正常结束的一轮留一条 stop；出错记词条的键和细节", () => {
  const f = foldChat([
    { t: 0, type: "turnStart" },
    { t: 1, type: "error", key: "err.chat.agentFailed", detail: "boom" },
    { t: 2, type: "turnEnd", stop: "cancelled" },
    { t: 3, type: "error", key: "err.chat.contextLost" },
  ]);
  assert.deepEqual(f.items.slice(1), [
    { kind: "stop", key: "e3", stop: "cancelled" },
    { kind: "error", key: "e4", errorKey: "err.chat.contextLost" },
  ]);
  assert.deepEqual(f.items[0], {
    kind: "error",
    key: "e2",
    errorKey: "err.chat.agentFailed",
    detail: "boom",
  });
});

test("提问在原地改状态；对不上的答复不动任何条目", () => {
  const ask: ChatEvent = {
    t: 0,
    type: "ask",
    id: "q",
    ask: { kind: "form", message: "选一个", schema: {} },
  };
  const f = foldChat([
    ask,
    {
      t: 1,
      type: "answer",
      id: "q",
      state: "answered",
      answer: { kind: "form", action: "accept" },
    },
    { t: 2, type: "answer", id: "nope", state: "expired" },
  ]);
  assert.equal(f.items.length, 1);
  const item = f.items[0];
  assert.equal(item?.kind === "ask" && item.state, "answered");
  assert.deepEqual(item?.kind === "ask" && item.answer, {
    kind: "form",
    action: "accept",
  });
  const expired = foldChat([
    ask,
    { t: 1, type: "answer", id: "q", state: "expired" },
  ]).items[0];
  assert.equal(expired?.kind === "ask" && expired.answer, undefined);
});

test("接着叠和一次叠完结果一样；没变的条目原样复用", () => {
  const whole = foldChat(run);
  let f = EMPTY_FOLD;
  for (const e of run) f = foldChat([e], f);
  assert.deepEqual(f.items, whole.items);
  const before = foldChat(run.slice(0, 11));
  // 只接一段正文（一轮结束会收尾没报完的工具，那条会换新）
  const after = foldChat(run.slice(11, 12), before);
  assert.equal(after.items[0], before.items[0]);
  assert.equal(after.items[3], before.items[3]);
  assert.notEqual(after.items[4], before.items[4]);
});

test("从头叠不碰别人的索引；旧版本里没有的下标不当真", () => {
  const a = foldChat(run);
  const b = foldChat(run);
  assert.notEqual(a.index, b.index);
  assert.equal(EMPTY_FOLD.index.size, 0);
  // 从旧的一份接着叠：共用索引里指向后面的条目不能被当成这份里的
  const old = foldChat(run.slice(0, 2));
  const later = foldChat(run.slice(2), old);
  const again = foldChat([tool(5000, "c1", { status: "failed" })], old);
  assert.equal(later.index, old.index);
  assert.deepEqual(
    again.items.map((i) => i.kind),
    ["user", "tools"],
  );
});

test("推送：接得上接着叠，重叠的跳过，缺了回 undefined", () => {
  const base = foldChat(run.slice(0, 5));
  const next = applyPush(base, 5, run.slice(5, 8));
  assert.equal(next?.count, 8);
  assert.equal(applyPush(base, 3, run.slice(3, 5)), base);
  assert.equal(applyPush(base, 6, run.slice(6, 8)), undefined);
  const overlap = applyPush(base, 4, run.slice(4, 8));
  assert.deepEqual(overlap?.items, next?.items);
});

test("长输出、长正文只留尾巴", () => {
  const big = "x".repeat(70_000);
  const f = foldChat([
    tool(0, "a", { output: "" }),
    tool(1, "a", { append: big }),
  ]);
  const out = tools(f.items[0])[0]?.output ?? "";
  assert.equal(out.length, 64_000);
  assert.ok(out.startsWith("…"));
});

test("一轮结束时 agent 没报完的工具调用记下结束时间（不再算在跑）；上一轮的不动", () => {
  const f = foldChat([
    { t: 0, type: "user", text: "a" },
    { t: 0, type: "turnStart" },
    tool(10, "x", { title: "old", status: "in_progress" }),
    { t: 20, type: "turnEnd", stop: "end_turn" },
    { t: 30, type: "user", text: "b" },
    { t: 30, type: "turnStart" },
    tool(40, "y", { title: "ls", status: "completed" }),
    tool(50, "z", { title: "rm", status: "pending" }),
    { t: 60, type: "text", text: "说到一半" },
    { t: 70, type: "turnEnd", stop: "cancelled" },
  ]);
  const [, first, , second] = f.items;
  assert.deepEqual(
    tools(first).map((x) => x.end),
    [20],
    "上一轮自己那次结束时收的",
  );
  assert.deepEqual(
    tools(second).map((x) => [x.title, x.status, x.end]),
    [
      ["ls", "completed", 40],
      ["rm", "pending", 70],
    ],
  );
  // 只收这一轮的：上一轮没收到结束（agent 掉线之类）留下的不归这次管
  const orphan = foldChat([
    tool(0, "o", { status: "pending" }),
    { t: 5, type: "user", text: "c" },
    { t: 5, type: "turnStart" },
    { t: 9, type: "turnEnd", stop: "end_turn" },
  ]);
  assert.equal(tools(orphan.items[0])[0]?.end, undefined);
  // 都收过了的不换新对象
  const again = foldChat([{ t: 80, type: "turnEnd", stop: "end_turn" }], f);
  assert.equal(again.items[3], f.items[3]);
});
