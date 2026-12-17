import assert from "node:assert/strict";
import { test } from "node:test";
import { linger } from "./linger.ts";

function fakeTimers() {
  const pending = new Map<number, { fn: () => void; at: number }>();
  let id = 0;
  let now = 0;
  return {
    timers: {
      set: (fn: () => void, ms: number) => {
        pending.set(++id, { fn, at: now + ms });
        return id;
      },
      clear: (handle: unknown) => void pending.delete(handle as number),
    },
    advance(ms: number) {
      now += ms;
      for (const [key, t] of [...pending]) {
        if (t.at <= now) {
          pending.delete(key);
          t.fn();
        }
      }
    },
  };
}

test("开着就马上开", () => {
  const seen: boolean[] = [];
  linger(true, 3000, (v) => seen.push(v), fakeTimers().timers);
  assert.deepEqual(seen, [true]);
});

test("关了要等够时间才关，没到点不关", () => {
  const clock = fakeTimers();
  const seen: boolean[] = [];
  linger(false, 3000, (v) => seen.push(v), clock.timers);
  clock.advance(2999);
  assert.deepEqual(seen, []);
  clock.advance(1);
  assert.deepEqual(seen, [false]);
});

test("没到点又开了（收尾被调）：不再关", () => {
  const clock = fakeTimers();
  const seen: boolean[] = [];
  const stop = linger(false, 3000, (v) => seen.push(v), clock.timers);
  clock.advance(1000);
  stop();
  clock.advance(5000);
  assert.deepEqual(seen, []);
});
