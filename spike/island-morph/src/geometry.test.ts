import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clientRect,
  contains,
  islandRect,
  islandWindowRect,
  menuBarHeight,
  toLocal,
} from "./geometry";

const display = {
  bounds: { x: 0, y: 0, width: 2560, height: 1440 },
  workArea: { x: 0, y: 30, width: 2560, height: 1410 },
};

test("菜单栏高度取工作区与屏幕顶部之差", () => {
  assert.equal(menuBarHeight(display), 30);
});

test("岛在屏幕顶部正中，高度等于菜单栏", () => {
  assert.deepEqual(islandRect(display), {
    x: 1185,
    y: 0,
    width: 190,
    height: 30,
  });
});

test("没有菜单栏高度时岛至少 24 高", () => {
  const d = { bounds: display.bounds, workArea: display.bounds };
  assert.equal(islandRect(d).height, 24);
});

test("客户端窗口落在工作区内", () => {
  const r = clientRect(display);
  assert.ok(contains(display.workArea, r));
  assert.equal(r.x, 800);
});

test("客户端窗口不超过小屏幕的工作区", () => {
  const small = {
    bounds: { x: 0, y: 0, width: 900, height: 600 },
    workArea: { x: 0, y: 25, width: 900, height: 575 },
  };
  assert.ok(contains(small.workArea, clientRect(small)));
});

test("屏幕坐标换成覆盖层内坐标", () => {
  const origin = { x: 100, y: 30, width: 800, height: 600 };
  assert.deepEqual(toLocal({ x: 150, y: 40, width: 10, height: 10 }, origin), {
    x: 50,
    y: 10,
    width: 10,
    height: 10,
  });
});

test("岛窗口只比岛大一圈，远小于屏幕", () => {
  const win = islandWindowRect(display);
  assert.deepEqual(win, { x: 1120, y: 0, width: 320, height: 64 });
  assert.ok(contains(win, islandRect(display)));
  assert.ok(win.width * win.height < display.bounds.width * 100);
});
