import assert from "node:assert/strict";
import { test } from "node:test";
import { sseStream } from "./sse-queue.ts";

test("慢消费者：1 MiB 事件溢出只留 resync，读空后恢复", async () => {
  const stream = sseStream({ onCancel() {} });
  const reader = stream.response().body?.getReader();
  assert.ok(reader);
  const data = "x".repeat(1024);
  for (let i = 0; i < 1024; i++) stream.send("value", data);
  let bytes = 0;
  let count = 0;
  for (;;) {
    const chunk = await reader.read();
    const text = new TextDecoder().decode(chunk.value);
    bytes += chunk.value?.byteLength ?? 0;
    if (text.includes("event: resync")) break;
    assert.match(text, /^event: value/);
    count++;
    assert.ok(bytes <= 64 * 1024 + 1100, "管道仅保留 64 KiB 加最后一条事件");
  }
  assert.ok(count > 0);
  stream.send("fresh", 1);
  assert.equal(
    new TextDecoder().decode((await reader.read()).value),
    "event: fresh\ndata: 1\n\n",
  );
  stream.close();
  assert.equal((await reader.read()).done, true);
});

test("队满仍能直接发 ping，取消只通知一次", async () => {
  let cancelled = 0;
  const stream = sseStream({
    maxBytes: 1,
    onCancel() {
      cancelled++;
    },
  });
  for (let i = 0; i < 100; i++) stream.send("x", "x".repeat(1024));
  stream.ping();
  const response = stream.response({ "x-test": "yes" });
  assert.equal(response.headers.get("content-type"), "text/event-stream");
  const reader = response.body?.getReader();
  assert.ok(reader);
  let ping = false;
  for (let i = 0; i < 70; i++) {
    const text = new TextDecoder().decode((await reader.read()).value);
    if (text === ": ping\n\n") {
      ping = true;
      break;
    }
  }
  assert.ok(ping);
  await reader.cancel();
  stream.send("ignored", {});
  stream.ping();
  stream.close();
  assert.equal(cancelled, 1);
});
