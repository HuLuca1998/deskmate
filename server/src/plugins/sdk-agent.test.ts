import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { createAgentSide, toolResult } from "./sdk-agent.ts";

function harness(main = true) {
  const handlers = new Map<string, (e: { data: string }) => void>();
  const es = {
    addEventListener(type: string, fn: (e: { data: string }) => void) {
      handlers.set(type, fn);
    },
  } as unknown as Parameters<typeof createAgentSide>[0];
  const sent: { action: string; body: Record<string, unknown> }[] = [];
  const call = async <T>(action: string, body?: unknown) => {
    sent.push({ action, body: body as Record<string, unknown> });
    return {} as T;
  };
  let changes = 0;
  const side = createAgentSide(es, call, main, () => changes++);
  const fire = (type: string, data: unknown) =>
    handlers.get(type)?.({ data: JSON.stringify(data) });
  return { side, sent, fire, changes: () => changes };
}

test("toolResult：字符串变文字，带 content 的原样（view 留着），别的连结构一起", () => {
  assert.deepEqual(toolResult("hi"), {
    content: [{ type: "text", text: "hi" }],
  });
  const withView = { content: [], view: { kind: "json", data: 1 } };
  assert.equal(toolResult(withView), withView);
  assert.deepEqual(toolResult({ a: 1 }), {
    content: [{ type: "text", text: '{"a":1}' }],
    structuredContent: { a: 1 },
  });
});

test("回执：登记了才订主题，撤回成败都交回；没登记的后台马上回不能撤", async () => {
  const h = harness();
  assert.equal(h.side.active(), false);
  h.fire("receipt.call", { callId: "r0", action: "undo", receipt: "x" });
  await tick();
  assert.equal(h.sent[0]?.body.callId, "r0");
  assert.match(String(h.sent[0]?.body.error), /cannot undo/);

  const seen: unknown[] = [];
  const off = h.side.receipts.handle((req) => {
    seen.push(req);
    if (req.receipt === "bad") throw new Error("gone");
  });
  assert.equal(h.side.active(), true);
  h.fire("receipt.call", { callId: "r1", action: "redo", receipt: "m1" });
  h.fire("receipt.call", { callId: "r2", action: "undo", receipt: "bad" });
  await tick();
  assert.deepEqual(seen, [
    { action: "redo", receipt: "m1" },
    { action: "undo", receipt: "bad" },
  ]);
  const r1 = h.sent.find((s) => s.body.callId === "r1")?.body;
  assert.deepEqual(r1?.result, { content: [{ type: "text", text: "ok" }] });
  assert.equal(h.sent.find((s) => s.body.callId === "r2")?.body.error, "gone");
  off();
  assert.equal(h.side.active(), false);
});

test("开场带入：文字放 content、条目放 structuredContent；页面（非后台）不订也不答", async () => {
  const h = harness();
  h.side.context.provide(async (req) => ({
    text: `for ${req.project}`,
    items: [{ id: "m1", title: "t" }],
  }));
  h.fire("context.call", {
    callId: "c1",
    request: { session: "s", project: "p", agent: "codex", audience: "owner" },
  });
  await tick();
  assert.deepEqual(h.sent.at(-1)?.body.result, {
    content: [{ type: "text", text: "for p" }],
    structuredContent: { items: [{ id: "m1", title: "t" }] },
  });

  const page = harness(false);
  page.side.context.provide(() => ({ text: "x" }));
  assert.equal(page.side.active(), false);
  page.fire("tool.call", { callId: "t1", name: "nope", args: {} });
  await tick();
  assert.equal(page.sent.length, 0);
});
