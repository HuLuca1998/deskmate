import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { connect } from "./sdk-runtime.ts";

test("SDK 工作区：hello 前不订、同项目去重、重连重订并 resync、最后取消 unwatch", async (t) => {
  const handlers = new Map<string, ((e: { data: string }) => void)[]>();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  class Source {
    addEventListener(type: string, fn: (e: { data: string }) => void) {
      const list = handlers.get(type) ?? [];
      list.push(fn);
      handlers.set(type, list);
    }
    close() {}
  }
  Object.defineProperty(globalThis, "EventSource", {
    value: Source,
    configurable: true,
  });
  t.after(() => {
    if (descriptor)
      Object.defineProperty(globalThis, "EventSource", descriptor);
    else Reflect.deleteProperty(globalThis, "EventSource");
  });
  const calls: { action: string; body: Record<string, unknown> }[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (input: string, init?: { body?: string }) => {
      const action = input.slice("/__api/v1/".length);
      const body = JSON.parse(init?.body ?? "{}");
      calls.push({ action, body });
      const data =
        action === "getContext"
          ? { id: "sample", apiVersion: "1.7.0", settings: {} }
          : action === "workspace.request"
            ? { granted: true }
            : null;
      return new Response(JSON.stringify({ code: 0, data }));
    },
  );
  const ctx = await connect();
  const emit = (type: string, data: unknown) => {
    for (const fn of handlers.get(type) ?? [])
      fn({ data: JSON.stringify(data) });
  };
  const notices: unknown[] = [];
  const off = ctx.workspace.watch("p", (n) => notices.push(n));
  const off2 = ctx.workspace.watch("p", (n) => notices.push(n));
  assert.equal(calls.filter((c) => c.action === "workspace.watch").length, 0);
  emit("hello", { stream: "one" });
  await tick();
  assert.deepEqual(
    calls.filter((c) => c.action === "workspace.watch").map((c) => c.body),
    [{ project: "p", stream: "one" }],
  );
  assert.equal(
    (notices[0] as { resyncRequired: boolean }).resyncRequired,
    true,
  );
  emit("workspace.invalidated", { project: "q", seq: 1 });
  assert.equal(notices.length, 2);
  emit("workspace.invalidated", { project: "p", seq: 2 });
  assert.deepEqual(notices.at(-1), { project: "p", seq: 2 });
  emit("hello", { stream: "two" });
  await tick();
  assert.equal(calls.filter((c) => c.action === "workspace.watch").length, 2);
  assert.equal(
    (notices.at(-1) as { resyncRequired: boolean }).resyncRequired,
    true,
  );
  off();
  off();
  assert.equal(calls.filter((c) => c.action === "workspace.unwatch").length, 0);
  off2();
  await tick();
  assert.deepEqual(calls.at(-1), {
    action: "workspace.unwatch",
    body: { stream: "two", project: "p" },
  });
  assert.equal(await ctx.workspace.request("p"), true);
  const params = new URL(
    ctx.workspace.contentUrl("a & b", "folder/x #?.png"),
    "https://example.com",
  ).searchParams;
  assert.equal(params.get("project"), "a & b");
  assert.equal(params.get("path"), "folder/x #?.png");
  await ctx.workspace.list("p", "src", { limit: 12 });
  await ctx.workspace.stat("p", ["a"]);
  await ctx.workspace.read("p", "a", { maxBytes: 10 });
  await ctx.git.log("p", { limit: 2, skip: 3 });
  await ctx.git.diff("p", "a", { staged: true });
  assert.equal(calls.at(-1)?.action, "git.diff?project=p&path=a&staged=true");
  assert.deepEqual(calls.find((c) => c.action === "workspace.stat")?.body, {
    project: "p",
    paths: ["a"],
  });
});
