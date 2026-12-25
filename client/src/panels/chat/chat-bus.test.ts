import assert from "node:assert/strict";
import { test } from "node:test";
import { type ChatEvent, readChatEvent } from "../../../../server/src/contract/chat/events.ts";
import { foldChat } from "../../../../server/src/contract/chat/fold.ts";
import { deliverChatAction, onChatAction, revealIndex } from "./chat-bus.ts";

test("交给开着的那个对话；没开着、没找到、参数坏的都回 false", () => {
  const got: unknown[] = [];
  const off = onChatAction("s1", {
    reveal: (at) => {
      got.push(at);
      return at.t > 0;
    },
    draft: (text) => got.push(text),
  });
  assert.equal(deliverChatAction("chat.reveal", { session: "s1", t: 5, id: "x" }), true);
  assert.equal(deliverChatAction("chat.reveal", { session: "s1", t: 0 }), false);
  assert.equal(deliverChatAction("chat.draft", { session: "s1", text: "保持周日" }), true);
  assert.deepEqual(got, [{ t: 5, id: "x" }, { t: 0 }, "保持周日"]);
  assert.equal(deliverChatAction("chat.draft", { session: "s1", text: "" }), false);
  assert.equal(deliverChatAction("chat.draft", { session: "s2", text: "a" }), false);
  assert.equal(deliverChatAction("chat.reveal", null), false);
  off();
  assert.equal(deliverChatAction("chat.draft", { session: "s1", text: "a" }), false);
});

test("先按 id 认；认不得找那时候最近的一条；比第一条还早就没有", () => {
  const events: ChatEvent[] = [
    { type: "user", t: 10, text: "一" },
    { type: "tool", t: 20, tool: { id: "a", title: "读", status: "completed" } },
    { type: "text", t: 25, text: "好" },
    { type: "user", t: 30, text: "二" },
  ].flatMap((e) => readChatEvent(e) ?? []);
  const f = foldChat(events);
  assert.equal(f.items[revealIndex(f, { t: 0, id: "a" })]?.kind, "tools");
  assert.equal(revealIndex(f, { t: 29 }), revealIndex(f, { t: 0, id: "a" }));
  assert.equal(revealIndex(f, { t: 99, id: "没有" }), f.items.length - 1);
  assert.equal(revealIndex(f, { t: 5 }), -1);
});
