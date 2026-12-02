import assert from "node:assert/strict";
import { test } from "node:test";
import { lyricsPositionAt, wordFillPlan } from "./lyrics-timing.ts";

const NOW = 1_800_000_000_000;

test("歌词位置：按 rate 往后推，暂停不动，时钟倒退不回退", () => {
  assert.equal(lyricsPositionAt({ positionMs: 1000, atMs: NOW - 500, rate: 1 }, NOW), 1500);
  assert.equal(lyricsPositionAt({ positionMs: 1000, atMs: NOW - 500, rate: 0 }, NOW), 1000);
  assert.equal(lyricsPositionAt({ positionMs: 1000, atMs: NOW + 500, rate: 1 }, NOW), 1000);
});

test("逐字填色计划：已唱完定在 1，未唱到按差值延迟，唱到一半接着推，暂停不动", () => {
  const clock = { positionMs: 2000, atMs: NOW, rate: 1 };
  // 已经唱完
  assert.deepEqual(wordFillPlan({ text: "人", startMs: 1000, endMs: 1500 }, clock, NOW), {
    from: 1,
    delayMs: 0,
    durationMs: 0,
    animate: false,
  });
  // 正在唱（一半）
  assert.deepEqual(wordFillPlan({ text: "皇", startMs: 1500, endMs: 2500 }, clock, NOW), {
    from: 0.5,
    delayMs: 0,
    durationMs: 500,
    animate: true,
  });
  // 还没唱到
  assert.deepEqual(wordFillPlan({ text: "登", startMs: 2500, endMs: 3100 }, clock, NOW), {
    from: 0,
    delayMs: 500,
    durationMs: 600,
    animate: true,
  });
  // 暂停：保留当前进度，不起动画
  assert.deepEqual(wordFillPlan({ text: "皇", startMs: 1500, endMs: 2500 }, { ...clock, rate: 0 }, NOW), {
    from: 0.5,
    delayMs: 0,
    durationMs: 0,
    animate: false,
  });
  // 倍速播放：延迟和时长都按 rate 折算
  assert.deepEqual(wordFillPlan({ text: "登", startMs: 2500, endMs: 3100 }, { ...clock, rate: 2 }, NOW), {
    from: 0,
    delayMs: 250,
    durationMs: 300,
    animate: true,
  });
});
