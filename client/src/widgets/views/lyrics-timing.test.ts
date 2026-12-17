import assert from "node:assert/strict";
import { test } from "node:test";
import {
  activeWordIndex,
  lineAt,
  lyricsPositionAt,
  neighbors,
  shouldHideLyrics,
  shouldPromoteWord,
  withLiveClock,
  wordFillPlan,
} from "./lyrics-timing.ts";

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

test("歌词自动隐藏：无播控歌词在无字或未播放时隐藏为透明，带播控卡片保留", () => {
  const active = { line: { text: "晴天" }, transparent: true, rate: 1 };
  assert.equal(shouldHideLyrics(active, true), false);
  assert.equal(shouldHideLyrics(active, false), true, "媒体暂停时隐藏");
  assert.equal(shouldHideLyrics({ ...active, rate: 0 }, true), true, "rate=0 时隐藏");
  assert.equal(shouldHideLyrics({ ...active, line: { text: "   " } }, true), true, "空白无字时自动透明隐藏");
  assert.equal(shouldHideLyrics({ line: { text: "" }, rate: 1 }, true), true, "非透明无播控且无字也自动透明");
  assert.equal(
    shouldHideLyrics({ line: { text: "" }, controls: true, rate: 0 }, false),
    false,
    "带播控的一体化卡片保留播控",
  );
});

test("合成层窗口：只命中正在唱和下一个字，暂停或整句唱完不分配", () => {
  const words = [
    { text: "微", startMs: 1000, endMs: 1400 },
    { text: "风", startMs: 1400, endMs: 1800 },
    { text: "轻", startMs: 2000, endMs: 2400 },
    { text: "吹", startMs: 2400, endMs: 2800 },
  ];
  assert.equal(activeWordIndex(words, { positionMs: 500, atMs: NOW, rate: 1 }, NOW), 0, "句前指向第一个字");
  assert.equal(activeWordIndex(words, { positionMs: 1500, atMs: NOW, rate: 1 }, NOW), 1, "正在唱第二个字");
  assert.equal(activeWordIndex(words, { positionMs: 1900, atMs: NOW, rate: 1 }, NOW), 2, "字间空隙指向下一个字");
  assert.equal(activeWordIndex(words, { positionMs: 2800, atMs: NOW, rate: 1 }, NOW), -1, "边界 endMs 视为唱完");
  assert.equal(activeWordIndex(words, { positionMs: 1500, atMs: NOW, rate: 0 }, NOW), -1, "暂停不分配合成层");
  assert.equal(activeWordIndex([], { positionMs: 0, atMs: NOW, rate: 1 }, NOW), -1, "空词表返回 -1");

  assert.deepEqual(
    words.map((_, i) => shouldPromoteWord(i, 1)),
    [false, true, true, false],
    "只给正在唱(1)和下一个字(2)开 will-change",
  );
  assert.deepEqual(
    words.map((_, i) => shouldPromoteWord(i, -1)),
    [false, false, false, false],
    "-1 时全关",
  );
});

test("整首歌词：按进度挑当前句（还没到第一句是 -1），给出离下一句还有多久；暂停、最后一句不排", () => {
  const lines = [
    { text: "一", startMs: 1000 },
    { text: "二", startMs: 3000 },
    { text: "三", startMs: 3000 },
    { text: "四", startMs: 8000 },
  ];
  const at = (positionMs: number, rate = 1, later = 0) => lineAt(lines, { positionMs, atMs: NOW, rate }, NOW + later);
  assert.deepEqual(at(0), { index: -1, untilNextMs: 1000 });
  assert.deepEqual(at(1000), { index: 0, untilNextMs: 2000 });
  // 同一时刻开始的两句取后一句
  assert.deepEqual(at(3000), { index: 2, untilNextMs: 5000 });
  // 时间往前走、两倍速
  assert.deepEqual(at(2000, 2, 1000), { index: 2, untilNextMs: 2000 });
  assert.deepEqual(at(9000), { index: 3, untilNextMs: undefined });
  assert.deepEqual(at(2000, 0), { index: 0, untilNextMs: undefined });
  assert.deepEqual(lineAt([], { positionMs: 5, atMs: NOW, rate: 1 }, NOW), { index: -1, untilNextMs: undefined });
});

test("歌词写了 trackKey：和正在播放对上用实时进度（暂停是 0）；对不上（刚换歌）先空着；没写的照旧", () => {
  const view = {
    line: { text: "一" },
    lines: [{ text: "一", startMs: 0 }],
    next: "二",
    positionMs: 5,
    atMs: 1,
    rate: 1,
    trackKey: "song-a",
  };
  const live = { trackKey: "song-a", positionMs: 9000, atMs: NOW, rate: 0 };
  assert.deepEqual(withLiveClock(view, live), { ...view, positionMs: 9000, atMs: NOW, rate: 0 });
  const other = withLiveClock(view, { ...live, trackKey: "song-b" });
  assert.equal(other.line.text, "");
  assert.equal(other.lines, undefined);
  assert.equal(other.next, undefined);
  assert.equal(other.rate, 0);
  assert.equal(withLiveClock(view, null).line.text, "");
  const { trackKey: _k, ...old } = view;
  assert.equal(withLiveClock(old, live), old, "没写 trackKey 的不动");
});

test("上下两行：这一句自己写了就用它的（译文、跳过空行），空串是不显示；没写取前后一句", () => {
  const lines = [
    { text: "a", startMs: 0 },
    { text: "b", startMs: 1000, next: "B 的译文", prev: "" },
    { text: "c", startMs: 2000 },
  ];
  assert.deepEqual(neighbors(lines, 0), { next: "b" });
  assert.deepEqual(neighbors(lines, 1), { next: "B 的译文" });
  assert.deepEqual(neighbors(lines, 2), { prev: "b" });
  // 还没到第一句：下一行是第一句
  assert.deepEqual(neighbors(lines, -1), { next: "a" });
});
