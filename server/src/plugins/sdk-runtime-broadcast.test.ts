import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { connect } from "./sdk-runtime.ts";

/**
 * 广播等自己的订阅生效再发：宿主只推给已订 message 的流（plugin-streams.ts 的 broadcast），
 * 页面一打开就 onMessage + broadcast，对方的回音会比订阅先到、被丢。记忆插件 0.1.1 就卡在「正在读取」。
 */
class FakeEventSource {
  static last: FakeEventSource | undefined;
  readonly handlers = new Map<string, (e: { data: string }) => void>();
  constructor() {
    FakeEventSource.last = this;
  }
  addEventListener(type: string, fn: (e: { data: string }) => void) {
    const previous = this.handlers.get(type);
    this.handlers.set(type, (e) => {
      previous?.(e);
      fn(e);
    });
  }
  emit(type: string, data: unknown) {
    this.handlers.get(type)?.({ data: JSON.stringify(data) });
  }
}

function setup(t: import("node:test").TestContext) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  Object.defineProperty(globalThis, "EventSource", {
    value: FakeEventSource,
    configurable: true,
  });
  t.after(() => {
    if (descriptor)
      Object.defineProperty(globalThis, "EventSource", descriptor);
    else Reflect.deleteProperty(globalThis, "EventSource");
  });
  const log: string[] = [];
  let release: () => void = () => {};
  t.mock.method(
    globalThis,
    "fetch",
    async (input: string, init?: { body?: string }) => {
      const action = input.split("/").at(-1) ?? "";
      if (action === "subscribe") {
        log.push("subscribe:start");
        await new Promise<void>((r) => {
          release = r;
        });
        log.push("subscribe:done");
      }
      if (action === "broadcast")
        log.push(
          `broadcast:${(JSON.parse(init?.body ?? "{}") as { stream?: string }).stream}`,
        );
      const data =
        action === "getContext"
          ? { id: "p", apiVersion: "1.11.0", settings: {} }
          : {};
      return new Response(JSON.stringify({ code: 0, data }));
    },
  );
  return { log, release: () => release() };
}

test("页面一打开就收发：广播等 hello、等订阅落地才发，带上自己的流编号", async (t) => {
  const h = setup(t);
  const ctx = await connect();
  const es = FakeEventSource.last as FakeEventSource;
  ctx.onMessage("memory.res", () => {});
  const sent = ctx.broadcast("memory.req", { id: "1" });
  await tick();
  assert.deepEqual(h.log, [], "hello 还没来：不发");
  es.emit("hello", { stream: "s1" });
  await tick();
  assert.deepEqual(h.log, ["subscribe:start"], "订阅还在路上：不发");
  h.release();
  await sent;
  assert.deepEqual(h.log, [
    "subscribe:start",
    "subscribe:done",
    "broadcast:s1",
  ]);
});

test("已经连好之后才加监听（哪怕写在广播后面）：等这次补订落地", async (t) => {
  const h = setup(t);
  const ctx = await connect();
  const es = FakeEventSource.last as FakeEventSource;
  es.emit("hello", { stream: "s2" });
  await tick();
  assert.deepEqual(h.log, [], "没有监听不订");
  // 先广播、同一拍里再加监听：也要等这次补订
  const sent = ctx.broadcast("y", 1);
  ctx.onMessage("x", () => {});
  await tick();
  assert.deepEqual(h.log, ["subscribe:start"]);
  h.release();
  await sent;
  assert.deepEqual(h.log.at(-1), "broadcast:s2");
  // 主题没变：不再等，直接发（等满 3 秒才发就是 hello 没认上）
  const t0 = Date.now();
  await ctx.broadcast("y", 2);
  assert.ok(Date.now() - t0 < 500, "连好后的广播不该等");
  assert.deepEqual(h.log.filter((l) => l === "subscribe:start").length, 1);
});

test("事件流一直连不上：最多等 3 秒照发，不卡死", {
  timeout: 2000,
}, async (t) => {
  const h = setup(t);
  const ctx = await connect();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sent = ctx.broadcast("y", 1);
  await tick();
  assert.deepEqual(h.log, []);
  t.mock.timers.tick(3000);
  await sent;
  assert.deepEqual(h.log, ["broadcast:undefined"]);
});
