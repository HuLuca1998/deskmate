import assert from "node:assert/strict";
import { test } from "node:test";
import {
  contentBounds,
  fillHomeGrid,
  fitScale,
  fitViewTransform,
  HOME_GRID,
  type HomeItem,
  pageSize,
  placeItems,
  placeMissing,
} from "./grid.ts";

const page = pageSize(HOME_GRID);

test("整页按 21×13、44、8 排出来是 1084×668", () => {
  assert.deepEqual(page, { width: 1084, height: 668 });
});

test("等比缩放：宽和高哪个先顶到边按哪个算", () => {
  // 面板很宽：按高算
  assert.equal(fitScale({ width: 3000, height: 668 + 56 }, page), 1);
  // 面板很高：按宽算
  assert.equal(fitScale({ width: 542 + 56, height: 3000 }, page), 0.5);
});

test("等比缩放：夹在最小和最大倍数之间", () => {
  assert.equal(fitScale({ width: 99999, height: 99999 }, page), 2);
  assert.equal(fitScale({ width: 60, height: 60 }, page), 0.2);
  assert.equal(fitScale({ width: 0, height: 0 }, page), 0.2);
});

test("内容边界与紧贴缩放：只包住实际组件，不为空行列留四周黑边", () => {
  assert.deepEqual(contentBounds([], HOME_GRID), { left: 0, top: 0, ...page });
  const placed = [
    { key: "a", widget: "clock", x: 2, y: 1, w: 4, h: 2 },
    { key: "b", widget: "lyrics", x: 6, y: 2, w: 4, h: 1 },
  ];
  const b = contentBounds(placed, HOME_GRID);
  // x: 2..10 (8 列 = 8*44 + 7*8 = 408), y: 1..3 (2 行 = 2*44 + 8 = 96)
  assert.deepEqual(b, { left: 2 * 52, top: 52, width: 408, height: 96 });
  const tf = fitViewTransform({ width: 428, height: 116 }, b, { margin: 10, min: 0.2, max: 2 });
  assert.equal(tf.scale, 1);
  // 内容左缘 104 映射后正好落在面板左边距 10，上缘 52 落在上边距 10
  assert.equal(tf.tx + b.left * tf.scale, 10);
  assert.equal(tf.ty + b.top * tf.scale, 10);

  // 光学垂直居中（anchorY=0.45）在宽屏上略微上提，且不越过 margin 边界
  const opt = fitViewTransform({ width: 1090, height: 756 }, b, { margin: 36, min: 0.2, max: 1.35, anchorY: 0.45 });
  assert.equal(opt.scale, 1.35);
  const topPx = opt.ty + b.top * opt.scale;
  const bottomPx = 756 - (topPx + b.height * opt.scale);
  assert.ok(topPx >= 36 && topPx < bottomPx, `预期上边距略小于下边距，top=${topPx}, bottom=${bottomPx}`);
});

test("动态铺满首页：按面板比例补满行数或列数，既保住已有组件又不留上下黑带", () => {
  // 较高面板（860×700）里组件占到第 20 列、第 10 行：缩到刚好放下 20 列，同时把行补满到 16 行
  const placed = [
    { key: "a", widget: "clock", x: 16, y: 0, w: 4, h: 2 },
    { key: "b", widget: "meter", x: 0, y: 8, w: 2, h: 2 },
  ];
  const filled = fillHomeGrid({ width: 860, height: 700 }, placed, 12);
  assert.equal(filled.grid.cols, 20);
  assert.ok(filled.grid.rows >= 15, `expected rows >= 15, got ${filled.grid.rows}`);
  const renderedH = pageSize(filled.grid).height * filled.scale;
  assert.ok(renderedH >= 640, `expected rendered height >= 640, got ${renderedH}`);
});

const sizes = (widget: string) =>
  widget === "clock"
    ? [
        { w: 4, h: 3 },
        { w: 2, h: 1 },
      ]
    : undefined;
const item = (over: Partial<HomeItem>): HomeItem => ({
  key: "a",
  widget: "clock",
  x: 0,
  y: 0,
  w: 4,
  h: 3,
  ...over,
});

test("摆法：好的照收", () => {
  const good = [item({}), item({ key: "b", x: 4, w: 2, h: 1 })];
  assert.deepEqual(placeItems(good, sizes, HOME_GRID), good);
});

test("摆法：不认识的组件、不支持的尺寸、编号重复的丢掉", () => {
  // 每一项编号不同、位置互不重叠，只因为它自己那一条毛病被丢掉
  const raw = [
    item({ key: "unknown", widget: "nope", x: 0 }),
    item({ key: "odd-size", x: 5, w: 3, h: 3 }),
    item({ key: "a", x: 10 }),
    item({ key: "a", x: 15 }),
    null,
    "clock",
    { ...item({ key: "string-x" }), x: "1" },
  ];
  assert.deepEqual(
    placeItems(raw, sizes, HOME_GRID).map((p) => `${p.key}@${p.x}`),
    ["a@10"],
  );
});

test("摆法：出界的丢掉，正好贴边的收下", () => {
  const raw = [
    item({ key: "edge", x: 17, y: 10 }),
    item({ key: "right", x: 18, y: 0 }),
    item({ key: "below", x: 0, y: 11 }),
    item({ key: "neg", x: -1, y: 5 }),
    item({ key: "frac", x: 0.5, y: 5 }),
  ];
  assert.deepEqual(
    placeItems(raw, sizes, HOME_GRID).map((p) => p.key),
    ["edge"],
  );
});

test("摆法：只能放到空格子上，和前面重叠的丢掉，挨着的不算重叠", () => {
  const raw = [
    item({ key: "a" }),
    item({ key: "overlap", x: 3, y: 2, w: 2, h: 1 }),
    item({ key: "beside", x: 4, y: 0, w: 2, h: 1 }),
    item({ key: "under", x: 0, y: 3, w: 2, h: 1 }),
  ];
  assert.deepEqual(
    placeItems(raw, sizes, HOME_GRID).map((p) => p.key),
    ["a", "beside", "under"],
  );
});

test("认不出的组件：位置留着画成淡格子；出界、和认得出的重叠、和前面的淡格子重叠的不画", () => {
  const live = [{ key: "a", widget: "system.media", x: 0, y: 0, w: 4, h: 2 }];
  const raw = [
    ...live,
    { key: "p1", widget: "lyrics.line", x: 4, y: 0, w: 4, h: 1 },
    { key: "p2", widget: "lyrics.line", x: 2, y: 1, w: 4, h: 1 },
    { key: "p3", widget: "lyrics.line", x: 20, y: 0, w: 4, h: 1 },
    { key: "p4", widget: "lyrics.line", x: 5, y: 0, w: 2, h: 1 },
    { key: "p5", widget: "lyrics.line", x: 4, y: 1, w: 2, h: 1 },
    { key: "retired", widget: "system.wifi", x: 8, y: 0, w: 1, h: 1 },
  ];
  assert.deepEqual(
    placeMissing(raw, live, { cols: 21, rows: 13 }).map((i) => i.key),
    ["p1", "p5"],
  );
});
