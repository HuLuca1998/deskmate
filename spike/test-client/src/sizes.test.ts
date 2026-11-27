import assert from "node:assert/strict";
import { test } from "node:test";
import { GRID_LIMITS, panelSize } from "./grid";
import {
  clampAlpha,
  findTier,
  islandWindowRect,
  menuBarHeight,
  rectInWindow,
  staticTiers,
  WINDOW_MARGIN,
} from "./sizes";

const display = {
  bounds: { x: 0, y: 0, width: 2560, height: 1440 },
  workArea: { x: 0, y: 30, width: 2560, height: 1410 },
};

test("静态 3 档从小到大", () => {
  const tiers = staticTiers(30);
  assert.deepEqual(
    tiers.map((t) => t.id),
    ["s", "m", "l"],
  );
  assert.deepEqual(
    tiers.map((t) => t.width),
    [140, 190, 240],
  );
});

test("静态高度跟着菜单栏走：小档更矮，中档齐平，大档更高", () => {
  assert.deepEqual(
    staticTiers(30).map((t) => t.height),
    [24, 30, 36],
  );
  assert.deepEqual(
    staticTiers(37).map((t) => t.height),
    [31, 37, 43],
  );
});

test("菜单栏高度至少按 24 算", () => {
  const noBar = { bounds: display.bounds, workArea: display.bounds };
  assert.equal(menuBarHeight(noBar), 24);
  assert.equal(menuBarHeight(display), 30);
});

test("岛窗口贴顶居中，比展开面板只多一圈边", () => {
  const rest = findTier(staticTiers(30), "m");
  const panel = panelSize(6, 2, rest.height, rest.width);
  const win = islandWindowRect(display, rest, panel);
  assert.equal(win.y, 0);
  assert.equal(win.width, panel.width + WINDOW_MARGIN * 2);
  assert.equal(win.height, panel.height + WINDOW_MARGIN);
  assert.equal(win.x + win.width / 2, 1280);
});

test("面板开到最大，岛窗口也远小于屏幕", () => {
  const rest = findTier(staticTiers(30), "l");
  const panel = panelSize(
    GRID_LIMITS.maxCols,
    GRID_LIMITS.maxRows,
    rest.height,
    rest.width,
  );
  const win = islandWindowRect(display, rest, panel);
  const screenArea = display.bounds.width * display.bounds.height;
  assert.ok((win.width * win.height) / screenArea < 0.1);
});

test("收起和展开在岛窗口里都贴顶、水平居中", () => {
  const rest = findTier(staticTiers(30), "s");
  const panel = panelSize(8, 3, rest.height, rest.width);
  const win = islandWindowRect(display, rest, panel);
  assert.deepEqual(rectInWindow(win, rest), {
    x: (win.width - 140) / 2,
    y: 0,
    width: 140,
    height: 24,
  });
  assert.deepEqual(rectInWindow(win, panel), {
    x: WINDOW_MARGIN,
    y: 0,
    width: panel.width,
    height: panel.height,
  });
});

test("透明度限制在 30% 到 100%", () => {
  assert.equal(clampAlpha(0.1), 0.3);
  assert.equal(clampAlpha(0.655), 0.66);
  assert.equal(clampAlpha(3), 1);
  assert.equal(clampAlpha(Number.NaN), 1);
});

test("找不到的档位直接报错", () => {
  assert.throws(() => findTier([], "m"));
});
