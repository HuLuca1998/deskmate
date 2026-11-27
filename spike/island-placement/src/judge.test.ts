import assert from "node:assert/strict";
import { test } from "node:test";
import { judge } from "./judge";

const requested = { x: 1170, y: 0, width: 220, height: 30 };

test("留在请求位置算 placed", () => {
  assert.equal(judge(requested, { ...requested }, 30), "placed");
});

test("被推到菜单栏下沿算 clamped", () => {
  assert.equal(judge(requested, { ...requested, y: 30 }, 30), "clamped");
  assert.equal(judge(requested, { ...requested, y: 44 }, 30), "clamped");
});

test("挪了位置但还压着菜单栏算 moved", () => {
  assert.equal(judge(requested, { ...requested, y: 12 }, 30), "moved");
});
