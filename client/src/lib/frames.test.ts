import assert from "node:assert/strict";
import { test } from "node:test";
import { FrameMeter, frameStats, SLOW_FRAME_MS } from "./frames.ts";

test("帧统计：中位数、最长一帧、超过中位数 1.5 倍的长帧", () => {
  const stats = frameStats("menu", [13.3, 13.4, 13.2, 13.3, 40]);
  assert.equal(stats.frames, 5);
  assert.equal(stats.medianMs, 13.3);
  assert.equal(stats.maxMs, 40);
  assert.equal(stats.slowFrames, 1);
});

test("帧统计：一帧不掉时 slowFrames 是 0；正好 1.5 倍不算长帧", () => {
  assert.equal(frameStats("x", [10, 10, 15]).slowFrames, 0);
  assert.equal(frameStats("x", []).frames, 0);
});

test("量帧器记的是相邻两帧的间隔；第一帧之前的等待单独记", () => {
  const meter = new FrameMeter("menu", 100);
  meter.tick(130);
  meter.tick(143);
  meter.tick(156);
  meter.tick(200);
  const stats = meter.finish();
  assert.equal(stats.waitMs, 30);
  assert.equal(stats.frames, 3);
  assert.equal(stats.maxMs, 44);
  assert.equal(stats.slowFrames, 1);
});

test("第一帧的时刻比动作还早（rAF 给的是帧开始的时刻）：等待记 0，不是负数", () => {
  const meter = new FrameMeter("menu", 100);
  meter.tick(95);
  meter.tick(108);
  const stats = meter.finish();
  assert.equal(stats.waitMs, 0);
  assert.equal(stats.frames, 1);
});

test("帧统计：整段都在掉帧时每一帧都算慢帧，不因为「大家一样慢」报成 0", () => {
  // 20 帧每秒：每帧都一样长，只和中位数比的话一个慢帧都数不出来
  assert.equal(frameStats("x", [50, 50, 50, 50]).slowFrames, 4);
  // 高刷屏上稳稳的 8ms：不算
  assert.equal(frameStats("x", [8.3, 8.3, 8.4, 8.3]).slowFrames, 0);
  // 60Hz 上稳稳的 16.7ms：也不算
  assert.equal(frameStats("x", [16.7, 16.6, 16.7, 16.8]).slowFrames, 0);
  assert.equal(SLOW_FRAME_MS, 25);
});
