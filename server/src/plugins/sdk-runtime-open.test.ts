import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as tick } from "node:timers/promises";

/**
 * sdk 一加载就挂上 message 监听，所以页面环境要在 import 之前摆好：这个文件自己一个进程，放心改全局。
 */
test("SDK 打开：页面登记前到的目标补发一次、只认父页面、后台不收；工具调用带来处；ctx.open 发给宿主", async (t) => {
  const toHost: unknown[] = [];
  const parent = {
    postMessage(m: { type?: unknown }) {
      toHost.push(m.type);
    },
  };
  let onMessage: ((e: { source: unknown; data: unknown }) => void) | undefined;
  const handlers = new Map<string, ((e: { data: string }) => void)[]>();
  class Source {
    addEventListener(type: string, fn: (e: { data: string }) => void) {
      handlers.set(type, [...(handlers.get(type) ?? []), fn]);
    }
    close() {}
  }
  Object.assign(globalThis, {
    parent,
    EventSource: Source,
    addEventListener: (type: string, fn: typeof onMessage) => {
      if (type === "message") onMessage = fn;
    },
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
          ? { id: "sample", apiVersion: "1.8.0", settings: {} }
          : action === "workspace.open"
            ? { target: { ...body.target, path: "a.md" } }
            : null;
      return new Response(JSON.stringify({ code: 0, data }));
    },
  );
  const { connect } = await import("./sdk-runtime.ts");
  assert.ok(onMessage, "sdk 应该一加载就听 message");
  const send = (data: unknown, source: unknown = parent) =>
    onMessage?.({ source, data });
  const target = { kind: "file", project: "p", path: "a.md", line: 3 };

  // 页面还没登记：先到两个，只留最后一个
  send({
    type: "deskmate:open",
    target: { ...target, line: 1 },
    source: "user",
  });
  send({ type: "deskmate:open", target, source: "agent" });
  // 收到一个就回宿主一声「收到」（宿主没等到的会在页面重载后补发）
  assert.deepEqual(toHost, [
    "deskmate:ready",
    "deskmate:opened",
    "deskmate:opened",
  ]);
  // 不是父页面发的、没有目标的不理
  send(
    { type: "deskmate:open", target: { ...target, line: 9 }, source: "user" },
    {},
  );
  send({ type: "deskmate:open", source: "user" });
  assert.equal(toHost.length, 3, "不收的不回「收到」");
  // 来源、种类、字段对不上的不收（不然会顶掉上面留着的那个）
  send({ type: "deskmate:open", target, source: "robot" });
  send({
    type: "deskmate:open",
    target: { ...target, kind: "diff" },
    source: "user",
  });
  send({
    type: "deskmate:open",
    target: { kind: "file", project: "p" },
    source: "user",
  });
  send({
    type: "deskmate:open",
    target: { ...target, line: "3" },
    source: "user",
  });
  send({
    type: "deskmate:open",
    target: { kind: "commit", project: "p" },
    source: "user",
  });

  const main = await connect({ role: "main" });
  const mainGot: unknown[] = [];
  main.onOpen((e) => mainGot.push(e));

  const ctx = await connect();
  const got: unknown[] = [];
  const off = ctx.onOpen((e) => got.push(e));
  assert.deepEqual(got, [{ target, source: "agent" }]);
  // 补发过的不再给后来登记的
  const late: unknown[] = [];
  ctx.onOpen((e) => late.push(e));
  assert.deepEqual(late, []);
  send({ type: "deskmate:open", target, source: "follow" });
  assert.equal(got.length, 2);
  assert.equal(late.length, 1);
  off();
  send({ type: "deskmate:open", target, source: "user" });
  assert.equal(got.length, 2);
  assert.deepEqual(mainGot, [], "后台没有页面，不收打开");

  // 工具调用：宿主给的来处原样交给 run
  const seen: unknown[] = [];
  await main.tools.register([
    { name: "show", description: "d", run: (_args, call) => seen.push(call) },
  ]);
  for (const fn of handlers.get("tool.call") ?? []) {
    fn({
      data: JSON.stringify({
        callId: "c1",
        name: "show",
        args: {},
        origin: { session: "s1", project: "p" },
      }),
    });
    fn({ data: JSON.stringify({ callId: "c2", name: "show", args: {} }) });
  }
  await tick();
  assert.deepEqual(seen.slice(0, 2), [
    { origin: { session: "s1", project: "p" } },
    {},
  ]);

  // ctx.open：项目提到外层（宿主按它查授权），回来的是转好的目标
  const abs = { kind: "file", project: "p", path: "/root/a.md" } as const;
  assert.deepEqual(await ctx.open(abs, { session: "s1" }), {
    ...abs,
    path: "a.md",
  });
  assert.deepEqual(calls.find((c) => c.action === "workspace.open")?.body, {
    project: "p",
    target: abs,
    session: "s1",
  });
});
