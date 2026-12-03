import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatEvent } from "../../../server/src/contract/chat/events.ts";
import { applyPush, foldAll, groupRows, splitDuration } from "./chat-feed.ts";

const base: ChatEvent[] = [
  { t: 0, type: "user", text: "hi" },
  { t: 1, type: "text", text: "a" },
];

test("推送接得上就接着叠；重叠的跳过；缺了回 undefined", () => {
  const prev = foldAll(base);
  const next = applyPush(prev, 2, [{ t: 2, type: "text", text: "b" }]);
  assert.equal(next?.count, 3);
  assert.equal(next?.items[1]?.kind === "text" && next.items[1].text, "ab");
  // 整份读回已经包含前一条：from=1 的两条里只叠后一条
  const overlap = applyPush(prev, 1, [
    { t: 1, type: "text", text: "a" },
    { t: 2, type: "text", text: "c" },
  ]);
  assert.equal(overlap?.items[1]?.kind === "text" && overlap.items[1].text, "ac");
  assert.equal(applyPush(prev, 0, base), prev);
  assert.equal(applyPush(prev, 5, [{ t: 9, type: "text", text: "x" }]), undefined);
});

const tool = (id: string, kind: string, extra: Record<string, unknown> = {}): ChatEvent => ({
  t: 0,
  type: "tool",
  tool: { id, kind: kind as "execute", status: "completed", ...extra },
});

test("相邻做完的工具调用收成一组，标题按种类挑；改文件的、没做完的不收", () => {
  const f = foldAll([
    tool("1", "execute"),
    tool("2", "execute"),
    tool("3", "execute"),
    { t: 0, type: "text", text: "x" },
    tool("4", "read"),
    tool("5", "search"),
    { t: 0, type: "text", text: "y" },
    tool("6", "execute"),
    tool("7", "edit", { diffs: [{ path: "a", old: null, new: "b" }] }),
    tool("8", "execute"),
    tool("9", "execute", { status: "in_progress" }),
  ]);
  const rows = groupRows(f.items);
  const shape = rows.map((r) => (r.kind === "group" ? `${r.label}:${r.tools.length}` : r.item.kind));
  assert.deepEqual(shape, ["commands:3", "text", "reads:2", "text", "tool", "tool", "tool", "tool"]);
});

test("混着的种类叫「工具」；一个的不收", () => {
  const rows = groupRows(foldAll([tool("1", "execute"), tool("2", "read")]).items);
  assert.equal(rows[0]?.kind === "group" && rows[0].label, "tools");
  assert.equal(groupRows(foldAll([tool("1", "execute")]).items)[0]?.kind, "item");
});

test("用时拆成分和秒", () => {
  assert.deepEqual(splitDuration(47_400), { minutes: 0, seconds: 47 });
  assert.deepEqual(splitDuration(65_000), { minutes: 1, seconds: 5 });
  assert.deepEqual(splitDuration(-5), { minutes: 0, seconds: 0 });
});
