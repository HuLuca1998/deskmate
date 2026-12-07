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
    this.handlers.set(type, fn);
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
  assert.equal(page.url, "/__api/v1/events?role=page");
  await connect({ role: "main" });
  assert.equal(FakeEventSource.instances[1]?.url, "/__api/v1/events?role=main");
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
  calls.length = 0;
  page.emit("resync");
  await tick();
  assert.deepEqual(calls, ["getContext"]);
});
