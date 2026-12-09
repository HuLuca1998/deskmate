import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { connect } from "./sdk-runtime.ts";

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  readonly url: string;
  readonly handlers = new Map<string, (e: { data: string }) => void>();
  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }
  addEventListener(type: string, fn: (e: { data: string }) => void) {
    const previous = this.handlers.get(type);
    this.handlers.set(type, (e) => {
      previous?.(e);
      fn(e);
    });
  }
  emit(type: string) {
    this.handlers.get(type)?.({ data: "{}" });
  }
}

test("SDK：默认 page、后台 main；resync 重取设置和有回调的快照，并触发回调", async (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  Object.defineProperty(globalThis, "EventSource", {
    value: FakeEventSource,
    configurable: true,
  });
  t.after(() => {
    if (descriptor)
      Object.defineProperty(globalThis, "EventSource", descriptor);
    else Reflect.deleteProperty(globalThis, "EventSource");
    FakeEventSource.instances = [];
  });
  const calls: string[] = [];
  let revision = 0;
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const action = input.split("/").at(-1) ?? "";
    calls.push(action);
    const data =
      action === "getContext"
        ? { id: "sample", apiVersion: "1.5.0", settings: { revision } }
        : action === "getMedia"
          ? { nowPlaying: null, available: true }
          : { cpu: revision };
    return new Response(JSON.stringify({ code: 0, data }));
  });
  const ctx = await connect();
  const page = FakeEventSource.instances[0];
  assert.ok(page);
  assert.equal(page.url, "/__api/v1/events?role=page&topics=");
  await connect({ role: "main" });
  assert.equal(
    FakeEventSource.instances[1]?.url,
    "/__api/v1/events?role=main&topics=",
  );
  calls.length = 0;
  revision = 1;
  const values: unknown[] = [];
  const media: unknown[] = [];
  const system: unknown[] = [];
  ctx.settings.onChange((v) => values.push(v));
  page.emit("resync");
  await tick();
  assert.deepEqual(calls, ["getContext"]);
  assert.deepEqual(ctx.settings.get(), { revision: 1 });
  const offMedia = ctx.media.onChange((np, available) =>
    media.push([np, available]),
  );
  const offSystem = ctx.system.onSnapshot((s) => system.push(s));
  calls.length = 0;
  revision = 2;
  page.emit("resync");
  await tick();
  assert.deepEqual(calls, ["getContext", "getMedia", "getSystem"]);
  assert.deepEqual(values, [{ revision: 1 }, { revision: 2 }]);
  assert.deepEqual(media, [[null, true]]);
  assert.deepEqual(system, [{ cpu: 2 }]);
  offMedia();
  offSystem();
  // 丢掉的那批里可能有 data、cache 的变化：监听收到一次「不知道哪个键」
  const keys: unknown[] = [];
  ctx.data.onChange((key) => keys.push(["data", key]));
  ctx.cache.onChange((key) => keys.push(["cache", key]));
  calls.length = 0;
  page.emit("resync");
  await tick();
  assert.deepEqual(calls, ["getContext"]);
  assert.deepEqual(keys, [
    ["data", null],
    ["cache", null],
  ]);
});

test("SDK 1.6：回调合批订阅、hello 重连补订、互通和 dispose 顺序", async (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  Object.defineProperty(globalThis, "EventSource", {
    value: FakeEventSource,
    configurable: true,
  });
  t.after(() => {
    if (descriptor)
      Object.defineProperty(globalThis, "EventSource", descriptor);
    else Reflect.deleteProperty(globalThis, "EventSource");
    Reflect.deleteProperty(globalThis, "__deskmateDispose");
    FakeEventSource.instances = [];
  });
  const calls: { action: string; body: Record<string, unknown> }[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (input: string, init?: { body?: string }) => {
      const action = input.split("/").at(-1) ?? "";
      calls.push({ action, body: JSON.parse(init?.body ?? "{}") });
      const data =
        action === "getContext"
          ? {
              id: "sample",
              apiVersion: "1.6.0",
              settings: {},
              api: { version: "1.6.0", granted: { workspace: false } },
            }
          : action === "setSettings"
            ? { n: 2 }
            : { open: 2, visible: 1 };
      return new Response(JSON.stringify({ code: 0, data }));
    },
  );
  const ctx = await connect({ role: "main" });
  const es = FakeEventSource.instances.at(-1);
  assert.ok(es);
  const emit = (type: string, value: unknown) =>
    es.handlers.get(type)?.({ data: JSON.stringify(value) });
  assert.equal(ctx.ui.visible(), false);
  assert.equal(ctx.api.version, "1.6.0");
  const media = ctx.media.onChange(() => {});
  const system = ctx.system.onSnapshot(() => {});
  const keys: unknown[] = [];
  const data = ctx.data.onChange((key) => keys.push(key));
  const cache = ctx.cache.onChange((key) => keys.push(key));
  const messages: unknown[] = [];
  const message = ctx.onMessage("a", (value) => messages.push(value));
  const presence: unknown[] = [];
  const offPresence = ctx.onPresence((p) => presence.push(p));
  await ctx.tools.register([
    { name: "one", description: "d", run: () => "ok" },
  ]);
  await tick();
  assert.equal(calls.filter((c) => c.action === "subscribe").length, 0);
  emit("hello", { stream: "first" });
  await tick();
  assert.deepEqual(calls.find((c) => c.action === "subscribe")?.body, {
    stream: "first",
    topics: [
      "media",
      "system",
      "tools",
      "presence",
      "message",
      "data",
      "cache",
    ],
  });
  calls.length = 0;
  media();
  system();
  data();
  cache();
  message();
  offPresence();
  await ctx.tools.register([]);
  await tick();
  assert.deepEqual(
    calls.filter((c) => c.action === "subscribe").map((c) => c.body),
    [{ stream: "first", topics: [] }],
  );
  ctx.onMessage("a", (value) => messages.push(value));
  ctx.onPresence((p) => presence.push(p));
  await tick();
  calls.length = 0;
  emit("hello", { stream: "second" });
  await tick();
  assert.equal(
    calls.find((c) => c.action === "subscribe")?.body.stream,
    "second",
  );
  emit("message", { topic: "a", data: 42 });
  emit("message", { topic: "b", data: 99 });
  assert.deepEqual(messages, [42]);
  emit("presence.changed", { open: 1, visible: 0 });
  const known: unknown[] = [];
  ctx.onPresence((p) => known.push(p));
  assert.deepEqual(known, [{ open: 1, visible: 0 }]);
  emit("resync", {});
  await tick();
  assert.deepEqual(presence.at(-1), { open: 2, visible: 1 });
  ctx.data.onChange((key) => keys.push(key));
  ctx.cache.onChange((key) => keys.push(key));
  emit("data.changed", { key: "x" });
  emit("cache.changed", { key: null });
  assert.deepEqual(keys, ["x", null]);
  await ctx.broadcast("a", 7);
  assert.deepEqual(
    calls.findLast((c) => c.action === "broadcast"),
    { action: "broadcast", body: { stream: "second", topic: "a", data: 7 } },
  );
  assert.deepEqual(await ctx.settings.set("n", 2), { n: 2 });
  assert.deepEqual(ctx.settings.get(), { n: 2 });
  const order: number[] = [];
  ctx.onDispose(async () => {
    await tick();
    order.push(1);
  });
  ctx.onDispose(() => {
    throw new Error("one failed");
  });
  const off = ctx.onDispose(() => {
    order.push(99);
  });
  off();
  ctx.onDispose(() => {
    order.push(2);
  });
  await (
    globalThis as unknown as { __deskmateDispose(): Promise<void> }
  ).__deskmateDispose();
  assert.deepEqual(order, [1, 2]);
});

test("SDK 页面消息：加载时缓存、父来源校验、坏尺寸丢弃、presence 和 pagehide", async (t) => {
  const descriptors = new Map(
    ["EventSource", "addEventListener", "parent"].map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  const handlers = new Map<
    string,
    (e: { source: unknown; data: unknown }) => void
  >();
  const parent = { postMessage() {} };
  Object.defineProperty(globalThis, "EventSource", {
    value: FakeEventSource,
    configurable: true,
  });
  Object.defineProperty(globalThis, "parent", {
    value: parent,
    configurable: true,
  });
  Object.defineProperty(globalThis, "addEventListener", {
    value: (
      type: string,
      fn: (e: { source: unknown; data: unknown }) => void,
    ) => handlers.set(type, fn),
    configurable: true,
  });
  t.after(() => {
    for (const [key, d] of descriptors) {
      if (d) Object.defineProperty(globalThis, key, d);
      else Reflect.deleteProperty(globalThis, key);
    }
    FakeEventSource.instances = [];
  });
  const requests: { action: string; body: unknown }[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string, init?: { body?: string }) => {
      requests.push({
        action: url.split("/").at(-1) ?? "",
        body: JSON.parse(init?.body ?? "{}"),
      });
      return new Response(
        JSON.stringify({
          code: 0,
          data: { id: "sample", apiVersion: "1.6.0", settings: {} },
        }),
      );
    },
  );
  const sdk = await import(`./sdk-runtime.ts?page-test=${Date.now()}`);
  const send = (data: unknown, source: unknown = parent) =>
    handlers.get("message")?.({ source, data });
  send({ type: "deskmate:visibility", visible: false });
  send({
    type: "deskmate:frame",
    width: 100,
    height: 50,
    cells: { w: 2, h: 1 },
    mode: "card",
  });
  const ctx = await sdk.connect();
  assert.equal(ctx.ui.visible(), false);
  assert.deepEqual(ctx.ui.frame(), {
    width: 100,
    height: 50,
    cells: { w: 2, h: 1 },
    mode: "card",
  });
  const frames: unknown[] = [];
  const visible: boolean[] = [];
  ctx.ui.onFrame((f: unknown) => frames.push(f));
  ctx.ui.onVisibility((v: boolean) => visible.push(v));
  const es = FakeEventSource.instances.at(-1);
  assert.ok(es);
  es.handlers.get("hello")?.({ data: JSON.stringify({ stream: "page-one" }) });
  await tick();
  assert.deepEqual(requests.at(-1), {
    action: "presence",
    body: { stream: "page-one", visible: false },
  });
  for (const bad of [
    { width: -1, height: 3 },
    { width: Infinity, height: 3 },
    { width: 2, height: NaN },
    { width: 2, height: 3, mode: "bad" },
    { width: 2, height: 3, cells: { w: -1, h: 2 } },
  ])
    send({ type: "deskmate:frame", ...bad });
  send({ type: "deskmate:frame", width: 200, height: 100 }, {});
  send({ type: "deskmate:visibility", visible: true }, {});
  assert.deepEqual(frames, []);
  assert.deepEqual(visible, []);
  send({ type: "deskmate:visibility", visible: true });
  send({ type: "deskmate:visibility", visible: true });
  send({ type: "deskmate:frame", width: 200, height: 100, mode: "expanded" });
  await tick();
  assert.deepEqual(visible, [true]);
  assert.equal(frames.length, 1);
  assert.deepEqual(requests.at(-1)?.body, {
    stream: "page-one",
    visible: true,
  });
  const disposed: number[] = [];
  ctx.onDispose(() => {
    disposed.push(1);
  });
  ctx.onDispose(async () => {
    disposed.push(2);
  });
  handlers.get("pagehide")?.({ source: null, data: null });
  assert.deepEqual(disposed, [1, 2]);
});
