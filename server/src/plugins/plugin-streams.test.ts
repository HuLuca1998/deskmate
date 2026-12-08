import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { ApiError } from "../contract/api/errors.ts";
import { placeholderManifest } from "../contract/plugins/info.ts";
import { EventHub } from "../http/events-hub.ts";
import { PluginState } from "../modules/plugins/state.ts";
import type { PluginApiDeps } from "./plugin-api.ts";
import {
  broadcast,
  closePluginStreams,
  eventStream,
  getPresence,
  setPresence,
  subscribeStream,
} from "./plugin-streams.ts";

function fixture(t: { after(fn: () => void): void }, permissions = true) {
  const m = placeholderManifest("sample");
  Object.assign(m.permissions, {
    media: permissions,
    systemMonitor: permissions,
    tools: permissions,
  });
  const listeners = {
    media: new Set<(s: unknown) => void>(),
    system: new Set<(s: unknown) => void>(),
    tools: new Set<(s: unknown) => void>(),
  };
  const state = new PluginState({}, new EventHub());
  const deps = {
    state,
    media: {
      subscribe(fn: (s: unknown) => void) {
        listeners.media.add(fn);
        return () => listeners.media.delete(fn);
      },
    },
    systemMonitor: {
      subscribe(fn: (s: unknown) => void) {
        listeners.system.add(fn);
        return () => listeners.system.delete(fn);
      },
    },
    tools: {
      subscribe(_id: string, fn: (s: unknown) => void) {
        listeners.tools.add(fn);
        return () => listeners.tools.delete(fn);
      },
    },
  } as unknown as PluginApiDeps;
  const flows: {
    events: { type: string; data: Record<string, unknown> }[];
    key: string;
    close(): void;
  }[] = [];
  t.after(() => closePluginStreams(m.id));
  async function open(query: string) {
    const abort = new AbortController();
    const response = eventStream(
      m.id,
      m,
      deps,
      new Request(`deskmate-plugin://sample/__api/v1/events?${query}`, {
        signal: abort.signal,
      }),
    );
    const reader = response.body?.getReader();
    assert.ok(reader);
    const events: { type: string; data: Record<string, unknown> }[] = [];
    void (async () => {
      while (true) {
        const { value, done } = await reader.read();
        if (done) return;
        const chunk = new TextDecoder().decode(value);
        const type = /event: ([^\n]+)/.exec(chunk)?.[1];
        const data = /data: (.+)/.exec(chunk)?.[1];
        if (type && data) events.push({ type, data: JSON.parse(data) });
      }
    })();
    await tick();
    const f = {
      events,
      key: events.find((e) => e.type === "hello")?.data.stream as string,
      close: () => abort.abort(),
    };
    flows.push(f);
    return f;
  }
  return { m, deps, state, listeners, open };
}

test("B1 新流按主题懒挂 system，替换主题及断开取消监听", async (t) => {
  const f = fixture(t);
  const flow = await f.open("topics=&role=main");
  assert.equal(f.listeners.system.size, 0);
  subscribeStream("sample", flow.key, ["system"]);
  assert.equal(f.listeners.system.size, 1);
  for (const fn of f.listeners.system) fn({ cpu: 12 });
  await tick();
  assert.equal(
    flow.events.filter((e) => e.type === "system.changed").length,
    1,
  );
  subscribeStream("sample", flow.key, []);
  assert.equal(f.listeners.system.size, 0);
  subscribeStream("sample", flow.key, ["media", "system", "tools"]);
  flow.close();
  assert.deepEqual(
    Object.values(f.listeners).map((s) => s.size),
    [0, 0, 0],
  );
  assert.throws(() => subscribeStream("other", flow.key, []), ApiError);
});

test("B1 老流按权限全推，绝不收到 data.changed 或新事件", async (t) => {
  const f = fixture(t);
  const flow = await f.open("role=main");
  assert.deepEqual(
    Object.values(f.listeners).map((s) => s.size),
    [1, 1, 1],
  );
  f.state.patchSettings("sample", [], {});
  f.state.patchData("sample", "key", 1);
  f.state.patchCache("sample", "key", 1);
  f.state.clearCache("sample");
  for (const fn of f.listeners.system) fn({ cpu: 9 });
  for (const fn of f.listeners.media) fn({ available: true, nowPlaying: null });
  for (const fn of f.listeners.tools) fn({ type: "tool.call", callId: "a" });
  await tick();
  assert.deepEqual(
    flow.events.map((e) => e.type),
    [
      "settings.changed",
      "cache.cleared",
      "system.changed",
      "media.changed",
      "tool.call",
    ],
  );
});

test("B1 权限不足忽略 media，page 忽略 tools 和 presence", async (t) => {
  const f = fixture(t, false);
  const flow = await f.open(
    "role=page&topics=media,system,tools,presence,unknown",
  );
  assert.deepEqual(
    Object.values(f.listeners).map((s) => s.size),
    [0, 0, 0],
  );
  assert.deepEqual(
    flow.events.map((e) => e.type),
    ["hello"],
  );
});

test("B1 page 即使有 tools 权限也不订阅 tools 或 presence", async (t) => {
  const f = fixture(t);
  const page = await f.open("role=page&topics=tools,presence");
  assert.equal(f.listeners.tools.size, 0);
  assert.deepEqual(
    page.events.map((e) => e.type),
    ["hello"],
  );
});

test("B2 presence 初始值、可见性、连接断开；相同值不重复推送", async (t) => {
  const f = fixture(t);
  const main = await f.open("role=main&topics=presence");
  assert.deepEqual(main.events.at(-1)?.data, { open: 0, visible: 0 });
  const page = await f.open("role=page&topics=");
  assert.deepEqual(getPresence("sample"), { open: 1, visible: 1 });
  setPresence("sample", page.key, true);
  setPresence("sample", page.key, false);
  setPresence("sample", page.key, false);
  setPresence("sample", main.key, true);
  await tick();
  assert.deepEqual(
    main.events.filter((e) => e.type === "presence.changed").map((e) => e.data),
    [
      { open: 0, visible: 0 },
      { open: 1, visible: 1 },
      { open: 1, visible: 0 },
    ],
  );
  page.close();
  await tick();
  assert.deepEqual(main.events.at(-1)?.data, { open: 0, visible: 0 });
});

test("B3 broadcast 跳过发送者、隔离主题订阅，数据与缓存带键推送", async (t) => {
  const f = fixture(t);
  const sender = await f.open("role=main&topics=message");
  const page = await f.open("role=page&topics=message,data,cache");
  await f.open("role=page&topics=");
  broadcast("sample", sender.key, "hello.world", { n: 1 });
  f.state.patchData("sample", "a", 1);
  f.state.saveData("sample", { b: 2 });
  f.state.patchCache("sample", "c", 3);
  f.state.saveCache("sample", {});
  f.state.clearCache("sample");
  await tick();
  assert.equal(sender.events.filter((e) => e.type === "message").length, 0);
  assert.deepEqual(
    page.events.filter((e) => e.type !== "hello").map((e) => [e.type, e.data]),
    [
      ["message", { topic: "hello.world", data: { n: 1 } }],
      ["data.changed", { type: "data.changed", key: "a" }],
      ["data.changed", { type: "data.changed", key: null }],
      ["cache.changed", { type: "cache.changed", key: "c" }],
      ["cache.changed", { type: "cache.changed", key: null }],
      ["cache.cleared", { type: "cache.cleared" }],
    ],
  );
  assert.throws(
    () => broadcast("sample", sender.key, "bad topic", null),
    ApiError,
  );
  assert.throws(
    () => broadcast("sample", sender.key, "ok", "文".repeat(30_000)),
    ApiError,
  );
  broadcast("sample", undefined, "ok", null);
  await tick();
  assert.equal(sender.events.filter((e) => e.type === "message").length, 1);
});
