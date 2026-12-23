import assert from "node:assert/strict";
import { test } from "node:test";
import { EventHub } from "./events-hub.ts";

test("连接数按种类数，进程内的订阅不占名额；退订两次不多减", () => {
  const hub = new EventHub();
  hub.subscribe(() => {});
  hub.subscribe(() => {});
  const offWs = hub.subscribe(() => {}, "ws");
  hub.subscribe(() => {}, "ws");
  const offSse = hub.subscribe(() => {}, "sse");
  assert.equal(hub.streams("ws"), 2);
  assert.equal(hub.streams("sse"), 1);
  offWs();
  offWs();
  offSse();
  assert.equal(hub.streams("ws"), 1);
  assert.equal(hub.streams("sse"), 0);
});

test("舞台的形变和 ping 不留给重连补发，别的照留；实时的订阅者都收得到", () => {
  const hub = new EventHub();
  const live: string[] = [];
  hub.subscribe((e) => live.push(e.type));
  hub.publish("settings.changed", { a: 1 });
  hub.publish("stage.close", { shot: "x".repeat(1000) });
  hub.publish("stage.open");
  hub.publish("ping");
  hub.publish("pins.changed");
  assert.deepEqual(live, [
    "settings.changed",
    "stage.close",
    "stage.open",
    "ping",
    "pins.changed",
  ]);
  const missed = hub.since(0);
  assert.ok(Array.isArray(missed));
  assert.deepEqual(
    missed.map((e) => e.type),
    ["settings.changed", "pins.changed"],
  );
});

test("同一个事件的 JSON 只序列化一次", () => {
  const hub = new EventHub();
  let calls = 0;
  const event = hub.publish("settings.changed", {
    toJSON() {
      calls++;
      return { ok: true };
    },
  });
  assert.equal(hub.json(event), hub.json(event));
  assert.equal(calls, 1);
  assert.deepEqual(JSON.parse(hub.json(event)).payload, { ok: true });
});

test("一个订阅者出错：别的订阅者照收，publish 不往外抛", (t) => {
  t.mock.method(console, "warn", () => {});
  const hub = new EventHub();
  const got: string[] = [];
  hub.subscribe(() => {
    throw new Error("boom");
  });
  hub.subscribe((e) => got.push(e.type));
  const event = hub.publish("settings.changed");
  assert.equal(event.type, "settings.changed");
  assert.deepEqual(got, ["settings.changed"]);
});
