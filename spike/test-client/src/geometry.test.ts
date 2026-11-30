import assert from "node:assert/strict";
import { test } from "node:test";
import { clientRect, contains, toLocal, toScreen } from "./geometry";

const display = {
  bounds: { x: 0, y: 0, width: 2560, height: 1440 },
  workArea: { x: 0, y: 30, width: 2560, height: 1410 },
};

test("客户端窗口落在工作区内", () => {
  const r = clientRect(display);
  assert.ok(contains(display.workArea, r));
  // 水平居中
  assert.equal(r.x, (display.workArea.width - r.width) / 2);
});

test("客户端窗口不超过小屏幕的工作区", () => {
  const small = {
    bounds: { x: 0, y: 0, width: 900, height: 600 },
    workArea: { x: 0, y: 25, width: 900, height: 575 },
  };
  assert.ok(contains(small.workArea, clientRect(small)));
});

test("屏幕坐标与窗口内坐标互相换算", () => {
  const origin = { x: 100, y: 30, width: 800, height: 600 };
  const onScreen = { x: 150, y: 40, width: 10, height: 10 };
  const local = toLocal(onScreen, origin);
  assert.deepEqual(local, { x: 50, y: 10, width: 10, height: 10 });
  assert.deepEqual(toScreen(local, origin), onScreen);
});
