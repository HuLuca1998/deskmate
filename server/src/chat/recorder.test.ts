import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatEvent } from "../contract/chat/events.ts";
import { merge, Recorder } from "./recorder.ts";

test("相邻的同类小块并起来，顺序不变", () => {
  const out: ChatEvent[][] = [];
  const r = new Recorder((e) => out.push(e), 10_000);
  r.add({ t: 1, type: "text", text: "a" });
  r.add({ t: 2, type: "text", text: "b" });
  r.add({ t: 3, type: "tool", tool: { id: "c", append: "x" } });
  r.add({
    t: 4,
    type: "tool",
    tool: { id: "c", append: "y", status: "completed" },
  });
  r.add({ t: 5, type: "text", text: "c" });
  assert.equal(out.length, 0);
  r.flush();
  assert.deepEqual(out, [
    [
      { t: 1, type: "text", text: "ab" },
      {
        t: 3,
        type: "tool",
        tool: { id: "c", append: "xy", status: "completed" },
      },
      { t: 5, type: "text", text: "c" },
    ],
  ]);
});

test("now：连同攒着的立刻交出去", () => {
  const out: ChatEvent[][] = [];
  const r = new Recorder((e) => out.push(e), 10_000);
  r.add({ t: 1, type: "thought", text: "x" });
  r.add({ t: 2, type: "turnEnd", stop: "end_turn" }, true);
  assert.equal(out.length, 1);
  assert.equal(out[0]?.length, 2);
});

test("攒到时间自己交", async () => {
  const out: ChatEvent[][] = [];
  const r = new Recorder((e) => out.push(e), 5);
  r.add({ t: 1, type: "text", text: "x" });
  await new Promise((res) => setTimeout(res, 30));
  assert.equal(out.length, 1);
});

test("工具：后来的整个换了输出，前面攒的追加作废；不同 id 不并", () => {
  assert.deepEqual(
    merge(
      { t: 1, type: "tool", tool: { id: "c", append: "old" } },
      { t: 2, type: "tool", tool: { id: "c", output: "new" } },
    ),
    { t: 1, type: "tool", tool: { id: "c", output: "new" } },
  );
  assert.equal(
    merge(
      { t: 1, type: "tool", tool: { id: "a" } },
      { t: 2, type: "tool", tool: { id: "b" } },
    ),
    undefined,
  );
  assert.equal(
    merge(
      { t: 1, type: "text", text: "a" },
      { t: 2, type: "thought", text: "b" },
    ),
    undefined,
  );
});

test("正文、思考：同一条消息的才并，换了 messageId 的分开存", () => {
  const a: ChatEvent = { t: 1, type: "text", text: "a", msg: "m1" };
  assert.deepEqual(merge(a, { t: 2, type: "text", text: "b", msg: "m1" }), {
    t: 1,
    type: "text",
    text: "ab",
    msg: "m1",
  });
  assert.equal(
    merge(a, { t: 2, type: "text", text: "b", msg: "m2" }),
    undefined,
  );
  assert.equal(
    merge(
      { t: 1, type: "thought", text: "a", msg: "r1" },
      { t: 2, type: "thought", text: "b", msg: "r2" },
    ),
    undefined,
  );
});
