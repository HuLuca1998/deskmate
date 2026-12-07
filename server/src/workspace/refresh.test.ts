import assert from "node:assert/strict";
import test from "node:test";
import { RefreshScheduler } from "./refresh.ts";

class Clock {
  time = 0;
  next = 0;
  timers = new Map<number, { due: number; fn: () => void }>();
  now = () => this.time;
  setTimer = (fn: () => void, ms: number) => {
    const id = ++this.next;
    this.timers.set(id, { fn, due: this.time + ms });
    return id;
  };
  clearTimer = (id: unknown) => {
    this.timers.delete(id as number);
  };
  async tick(ms: number) {
    const target = this.time + ms;
    while (true) {
      const entry = [...this.timers]
        .filter(([, v]) => v.due <= target)
        .sort((a, b) => a[1].due - b[1].due)[0];
      if (!entry) break;
      this.time = entry[1].due;
      this.timers.delete(entry[0]);
      entry[1].fn();
      await Promise.resolve();
      await Promise.resolve();
    }
    this.time = target;
    await Promise.resolve();
    await Promise.resolve();
  }
}
test("刷新：连续 20ms poke 三秒，每千毫秒必刷，停手后尾随刷新", async () => {
  const clock = new Clock();
  const times: number[] = [];
  const scheduler = new RefreshScheduler({
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    run: async () => {
      times.push(clock.time);
    },
  });
  for (let i = 0; i < 150; i++) {
    scheduler.poke();
    await clock.tick(20);
  }
  assert.ok(times.length >= 3, "连续写入不能饿死 maxWait 刷新");
  for (let i = 0; i < times.length; i++)
    assert.ok((times[i] ?? 0) - (times[i - 1] ?? 0) <= 1000);
  scheduler.poke();
  await clock.tick(299);
  const before = times.length;
  await clock.tick(1);
  assert.equal(times.length, before + 1);
  assert.equal(times.at(-1), 3300);
  scheduler.dispose();
  assert.equal(clock.timers.size, 0);
});
test("刷新：500ms 慢任务不并发，运行期间只合并一次，错误不阻塞下轮", async () => {
  const clock = new Clock();
  let active = 0;
  let max = 0;
  let runs = 0;
  const scheduler = new RefreshScheduler({
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    run: async () => {
      runs++;
      active++;
      max = Math.max(max, active);
      await new Promise<void>((resolve) => clock.setTimer(resolve, 500));
      active--;
      if (runs === 1) throw new Error("模拟刷新失败");
    },
  });
  scheduler.poke();
  await clock.tick(300);
  assert.equal(active, 1);
  for (let i = 0; i < 20; i++) {
    scheduler.poke();
    await clock.tick(20);
  }
  assert.equal(runs, 1);
  await clock.tick(100);
  assert.equal(active, 0);
  await clock.tick(180);
  assert.equal(runs, 2);
  assert.equal(max, 1);
  await clock.tick(500);
  assert.equal(active, 0);
  assert.equal(runs, 2);
  scheduler.poke();
  scheduler.dispose();
  await clock.tick(1000);
  assert.equal(runs, 2);
});
test("刷新：dispose 后不再排任务", async () => {
  const clock = new Clock();
  let runs = 0;
  const s = new RefreshScheduler({
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    run: async () => {
      runs++;
    },
  });
  s.poke();
  s.dispose();
  s.poke();
  await clock.tick(1000);
  assert.equal(runs, 0);
});
