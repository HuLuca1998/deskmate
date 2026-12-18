import assert from "node:assert/strict";
import { test } from "node:test";
import { STAGE_MARGIN, stageArea } from "./stage.ts";

const SCREEN = { x: 0, y: 0, width: 2560, height: 1440 };
const ISLAND = { x: 1185, y: 0, width: 190, height: 38 };

test("舞台盖岛和客户端的并集，四周留边", () => {
  const target = { x: 660, y: 256, width: 1240, height: 800 };
  assert.deepEqual(stageArea(ISLAND, target, SCREEN), {
    x: 660 - STAGE_MARGIN,
    y: 0,
    width: 1240 + 2 * STAGE_MARGIN,
    height: 256 + 800 + STAGE_MARGIN,
  });
});

test("贴着屏幕边的不出屏幕；小数往外取整", () => {
  const target = { x: 10.4, y: 30, width: 2549.2, height: 1405.5 };
  assert.deepEqual(stageArea(ISLAND, target, SCREEN), SCREEN);
  const area = stageArea(
    ISLAND,
    { x: 300.6, y: 400.2, width: 100.1, height: 100.1 },
    SCREEN,
  );
  assert.equal(area.x, Math.floor(300.6 - STAGE_MARGIN));
  assert.equal(
    area.x + area.width,
    Math.ceil(ISLAND.x + ISLAND.width + STAGE_MARGIN),
  );
});

test("屏幕原点不在 0,0（副屏在左边时主屏的坐标）也照样夹住", () => {
  const screen = { x: 1440, y: -200, width: 2560, height: 1440 };
  const island = { x: 1440 + 1185, y: -200, width: 190, height: 38 };
  const target = { x: 1440 + 5, y: -195, width: 800, height: 600 };
  const area = stageArea(island, target, screen);
  assert.equal(area.x, 1440);
  assert.equal(area.y, -200);
});

test("岛在客户端左边、上边：并集照样把岛包进去", () => {
  const target = { x: 1500, y: 300, width: 800, height: 600 };
  const area = stageArea(ISLAND, target, SCREEN);
  assert.equal(area.x, ISLAND.x - STAGE_MARGIN);
  assert.equal(area.y, 0);
  assert.equal(area.x + area.width, target.x + target.width + STAGE_MARGIN);
  assert.equal(area.y + area.height, target.y + target.height + STAGE_MARGIN);
});
