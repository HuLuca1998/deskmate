import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CAMERA_WIDTH,
  hasCamera,
  islandLayout,
  menuBarHeight,
  panelSize,
  readIslandLayout,
  restSize,
  WINDOW_MARGIN,
} from "./island.ts";

/** 有刘海的 MacBook Pro 14"：1512 × 982，菜单栏 38 */
const NOTCH = {
  bounds: { x: 0, y: 0, width: 1512, height: 982 },
  workArea: { x: 0, y: 38, width: 1512, height: 944 },
  internal: true,
};
/** 外接屏：菜单栏 24，从 x=1512 开始 */
const EXTERNAL = {
  bounds: { x: 1512, y: 0, width: 2560, height: 1440 },
  workArea: { x: 1512, y: 24, width: 2560, height: 1416 },
  internal: false,
};

test("菜单栏高度和刘海：内建屏、菜单栏高的才算有摄像头", () => {
  assert.equal(menuBarHeight(NOTCH.bounds, NOTCH.workArea), 38);
  assert.equal(
    menuBarHeight(EXTERNAL.bounds, { ...EXTERNAL.workArea, y: 0 }),
    24,
  );
  assert.equal(hasCamera(true, 38), true);
  assert.equal(hasCamera(true, 24), false);
  assert.equal(hasCamera(false, 38), false);
});

test("收起：三档跟着菜单栏的高度；有摄像头时两边留出翼", () => {
  assert.deepEqual(restSize("s", 24, false), { width: 140, height: 18 });
  assert.deepEqual(restSize("m", 24, false), { width: 190, height: 24 });
  assert.deepEqual(restSize("l", 24, false), { width: 240, height: 30 });
  const notch = restSize("m", 38, true);
  assert.equal(notch.height, 38);
  assert.ok(notch.width >= CAMERA_WIDTH + 2 * 38 * 1.6, `${notch.width}`);
});

test("展开：格子排得下、顶上一条和收起一样高、不比收起窄", () => {
  const rest = { width: 190, height: 24 };
  assert.deepEqual(panelSize(8, 3, rest), {
    width: 24 + 8 * 44 + 7 * 8,
    height: 24 + 8 + 3 * 44 + 2 * 8 + 12,
  });
  assert.equal(panelSize(4, 1, { width: 400, height: 38 }).width, 400);
});

test("窗口：贴着屏幕顶、水平居中、只比岛大一圈；岛在窗口里贴顶居中", () => {
  for (const screen of [NOTCH, EXTERNAL]) {
    const { window: win, layout } = islandLayout(screen, {
      size: "m",
      cols: 8,
      rows: 3,
    });
    assert.equal(win.y, screen.bounds.y);
    assert.equal(
      win.x - screen.bounds.x,
      screen.bounds.x + screen.bounds.width - (win.x + win.width),
    );
    assert.equal(win.width, layout.panel.width + WINDOW_MARGIN * 2);
    assert.equal(win.height, layout.panel.height + WINDOW_MARGIN);
    assert.ok(win.width < screen.bounds.width / 2, "不盖满屏幕");
    for (const r of [layout.rest, layout.panel]) {
      assert.equal(r.y, 0);
      assert.equal(r.x * 2 + r.width, win.width);
    }
  }
  assert.equal(
    islandLayout(NOTCH, { size: "m", cols: 8, rows: 3 }).layout.camera,
    CAMERA_WIDTH,
  );
  assert.equal(
    islandLayout(EXTERNAL, { size: "m", cols: 8, rows: 3 }).layout.camera,
    0,
  );
});

test("收的一端：外形不对、格数越界的不收", () => {
  const good = islandLayout(NOTCH, { size: "l", cols: 6, rows: 2 }).layout;
  assert.deepEqual(readIslandLayout(JSON.parse(JSON.stringify(good))), good);
  assert.equal(readIslandLayout({ ...good, cols: 40 }), undefined);
  assert.equal(readIslandLayout({ ...good, rest: { x: 1 } }), undefined);
  assert.equal(readIslandLayout(null), undefined);
});

test("常驻显示行数：pinnedRows > 0 时算出 pinnedPanel，且不超过总行数", () => {
  const { layout: zero } = islandLayout(NOTCH, {
    size: "m",
    cols: 8,
    rows: 3,
    pinnedRows: 0,
  });
  assert.equal(zero.pinnedRows, 0);
  assert.equal(zero.pinnedPanel, undefined);

  const { layout: two } = islandLayout(NOTCH, {
    size: "m",
    cols: 8,
    rows: 3,
    pinnedRows: 2,
  });
  assert.equal(two.pinnedRows, 2);
  assert.ok(two.pinnedPanel);
  assert.ok(two.pinnedPanel.height > two.rest.height);
  assert.ok(two.pinnedPanel.height < two.panel.height);
  assert.deepEqual(readIslandLayout(JSON.parse(JSON.stringify(two))), two);

  const { layout: clamped } = islandLayout(NOTCH, {
    size: "m",
    cols: 8,
    rows: 2,
    pinnedRows: 5,
  });
  assert.equal(clamped.pinnedRows, 2);
  assert.equal(clamped.pinnedPanel?.height, clamped.panel.height);
});
