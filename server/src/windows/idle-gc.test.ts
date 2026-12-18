import assert from "node:assert/strict";
import { test } from "node:test";
import { idleGc } from "./idle-gc.ts";

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("连着要几次只回收一次，在最后一次之后", async () => {
  let runs = 0;
  const schedule = idleGc(30, () => runs++);
  schedule();
  await tick(15);
  schedule();
  await tick(20);
  assert.equal(runs, 0, "最后一次之后还没到时间");
  await tick(30);
  assert.equal(runs, 1);
});

test("真回收：打开回收开关、回收一次，不抛错（抛了会在定时器里成未捕获的错，测试失败）", async () => {
  idleGc(1)();
  await tick(20);
});
