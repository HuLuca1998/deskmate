import assert from "node:assert/strict";
import { test } from "node:test";
import { dockOf, overflowDocks, planOpen, sideSize, slotOf } from "./slots.ts";

const chat = { left: 241, top: 40, width: 600, height: 500 };

test("在对话的哪一边：左、右看整组在不在对话外侧，其余都算下", () => {
  assert.equal(dockOf({ left: 0, top: 40, width: 240, height: 500 }, chat), "left");
  assert.equal(dockOf({ left: 842, top: 40, width: 300, height: 500 }, chat), "right");
  assert.equal(dockOf({ left: 0, top: 541, width: 1142, height: 200 }, chat), "bottom");
  // 在对话上面的也算下：重开时放下面
  assert.equal(dockOf({ left: 241, top: 0, width: 600, height: 39 }, chat), "bottom");
  // 和对话左右对齐、只在下面的（没有横贯）也是下
  assert.equal(dockOf({ left: 241, top: 541, width: 600, height: 200 }, chat), "bottom");
});

test("记位置：左右记宽、下面记高", () => {
  assert.deepEqual(slotOf({ left: 0, top: 40, width: 240.4, height: 500 }, chat), { dock: "left", size: 240 });
  assert.deepEqual(slotOf({ left: 0, top: 541, width: 1142, height: 199.6 }, chat), { dock: "bottom", size: 200 });
});

test("另起一组的大小：没记过用默认，记过用记的，都收在对话让得出的范围里", () => {
  assert.equal(sideSize("left", chat), 220); // 默认 240，对话只让得出 220
  assert.equal(sideSize("left", { width: 1000, height: 500 }), 240);
  assert.equal(sideSize("right", { width: 1000, height: 500 }), 420);
  assert.equal(sideSize("bottom", { width: 1000, height: 600 }), 192);
  assert.equal(sideSize("right", { width: 1000, height: 500 }, 300), 300);
  assert.equal(sideSize("right", { width: 1000, height: 500 }, 900), 620);
  assert.equal(sideSize("left", { width: 1000, height: 500 }, 50), 200);
});

test("对话让不出地方就不开", () => {
  assert.equal(sideSize("left", { width: 579, height: 500 }), undefined);
  assert.equal(sideSize("bottom", { width: 1000, height: 359 }), undefined);
  assert.equal(sideSize("bottom", { width: 1000, height: 360 }), 140);
  assert.equal(sideSize("left", { width: Number.NaN, height: 500 }), undefined);
});

test("重开：那一边有视图就叠进去，没有就另起一组；记过的位置优先于清单的默认", () => {
  const big = { width: 1000, height: 600 };
  assert.deepEqual(planOpen([], big, undefined, "left"), { kind: "side", dock: "left", size: 240 });
  assert.deepEqual(planOpen([{ id: "ws/git", dock: "bottom" }], big, undefined, "bottom"), {
    kind: "within",
    reference: "ws/git",
  });
  // 主人把它挪到过右边：回右边，不回清单写的左边
  assert.deepEqual(planOpen([], big, { dock: "right", size: 333 }, "left"), { kind: "side", dock: "right", size: 333 });
  assert.deepEqual(planOpen([{ id: "ws/preview", dock: "right" }], big, { dock: "right", size: 333 }, "left"), {
    kind: "within",
    reference: "ws/preview",
  });
  assert.deepEqual(planOpen([], { width: 400, height: 600 }, undefined, "left"), { kind: "noRoom" });
  // 叠进现成的一组不用对话再让地方
  assert.deepEqual(planOpen([{ id: "a/b", dock: "left" }], { width: 400, height: 600 }, undefined, "left"), {
    kind: "within",
    reference: "a/b",
  });
});

test("变小了收哪几边：先右后左，够了就停；下面只看高度", () => {
  const all = new Set(["left", "right", "bottom"] as const);
  assert.deepEqual(overflowDocks({ width: 780, height: 600 }, all), []);
  assert.deepEqual(overflowDocks({ width: 779, height: 600 }, all), ["right"]);
  assert.deepEqual(overflowDocks({ width: 579, height: 600 }, all), ["right", "left"]);
  assert.deepEqual(overflowDocks({ width: 579, height: 600 }, new Set(["left"] as const)), ["left"]);
  assert.deepEqual(overflowDocks({ width: 300, height: 600 }, new Set(["bottom"] as const)), []);
  assert.deepEqual(overflowDocks({ width: 900, height: 359 }, all), ["bottom"]);
  assert.deepEqual(overflowDocks({ width: 900, height: 360 }, all), []);
});
