import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clampAlpha,
  findTier,
  HOVER_TIERS,
  islandWindowRect,
  menuBarHeight,
  staticTiers,
  tierRectInWindow,
  WINDOW_MARGIN,
} from "./sizes";

const display = {
  bounds: { x: 0, y: 0, width: 2560, height: 1440 },
  workArea: { x: 0, y: 30, width: 2560, height: 1410 },
};

test("静态与悬停各 3 档，从小到大", () => {
  const rest = staticTiers(30);
  for (const tiers of [rest, HOVER_TIERS]) {
    assert.deepEqual(
      tiers.map((t) => t.id),
      ["s", "m", "l"],
    );
    for (const [i, tier] of tiers.entries()) {
      const prev = tiers[i - 1];
      if (!prev) continue;
      assert.ok(tier.width > prev.width && tier.height > prev.height);
    }
  }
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

test("任何悬停档都比任何静态档大", () => {
  const largestRest = findTier(staticTiers(37), "l");
  const smallestHover = findTier(HOVER_TIERS, "s");
  assert.ok(smallestHover.width > largestRest.width);
  assert.ok(smallestHover.height > largestRest.height);
});

test("岛窗口贴顶居中，比悬停档只多一圈边", () => {
  const rest = findTier(staticTiers(30), "m");
  for (const hover of HOVER_TIERS) {
    const win = islandWindowRect(display, rest, hover);
    assert.equal(win.y, 0);
    assert.equal(win.width, hover.width + WINDOW_MARGIN * 2);
    assert.equal(win.height, hover.height + WINDOW_MARGIN);
    assert.equal(win.x + win.width / 2, 1280);
  }
});

test("最大的岛窗口也远小于屏幕", () => {
  const win = islandWindowRect(
    display,
    findTier(staticTiers(30), "l"),
    findTier(HOVER_TIERS, "l"),
  );
  const screenArea = display.bounds.width * display.bounds.height;
  assert.ok((win.width * win.height) / screenArea < 0.05);
});

test("各档在岛窗口里贴顶、水平居中", () => {
  const rest = findTier(staticTiers(30), "s");
  const hover = findTier(HOVER_TIERS, "l");
  const win = islandWindowRect(display, rest, hover);
  assert.deepEqual(tierRectInWindow(win, rest), {
    x: 234,
    y: 0,
    width: 140,
    height: 24,
  });
  assert.deepEqual(tierRectInWindow(win, hover), {
    x: WINDOW_MARGIN,
    y: 0,
    width: 560,
    height: 200,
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
