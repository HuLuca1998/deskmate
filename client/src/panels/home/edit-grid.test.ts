import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addItem,
  canPlace,
  cellNear,
  emptyCells,
  firstFree,
  moveItem,
  nextResizeSize,
  pickResizeSize,
  removeItem,
  resizeItem,
} from "./edit-grid.ts";
import type { HomeItem } from "./grid.ts";

const GRID = { cols: 6, rows: 3, cell: 44, gap: 8 };
const A: HomeItem = { key: "a", widget: "system.media", x: 0, y: 0, w: 4, h: 2 };
const B: HomeItem = { key: "b", widget: "system.wifi", x: 4, y: 0, w: 1, h: 1 };

test("只能放空格子：出界、和别人重叠不行；挪自己不算和自己重叠", () => {
  assert.equal(canPlace([A, B], { w: 1, h: 1 }, { x: 5, y: 0 }, GRID), true);
  assert.equal(canPlace([A, B], { w: 1, h: 1 }, { x: 4, y: 0 }, GRID), false);
  assert.equal(canPlace([A, B], { w: 2, h: 1 }, { x: 5, y: 2 }, GRID), false, "出右边界");
  assert.equal(canPlace([A, B], { w: 1, h: 1 }, { x: 0, y: -1 }, GRID), false);
  assert.equal(canPlace([A, B], A, { x: 1, y: 1 }, GRID, "a"), true, "挪 a 时不算和 a 自己重叠");
  assert.equal(canPlace([A, B], A, { x: 1, y: 1 }, GRID), false);
});

test("对格子：按左上角最近的那一格，夹在格子里", () => {
  assert.deepEqual(cellNear(70, 30, { w: 1, h: 1 }, GRID), { x: 1, y: 1 });
  assert.deepEqual(cellNear(-90, 500, { w: 2, h: 1 }, GRID), { x: 0, y: 2 });
  assert.deepEqual(cellNear(999, 0, { w: 4, h: 2 }, GRID), { x: 2, y: 0 });
});

test("第一个空位、空格子、挪、删、加", () => {
  assert.deepEqual(firstFree([A, B], { w: 2, h: 1 }, GRID), { x: 4, y: 1 });
  assert.equal(firstFree([A, B], { w: 6, h: 1 }, GRID)?.y, 2);
  assert.equal(firstFree([A, B], { w: 6, h: 2 }, GRID), undefined);
  assert.equal(emptyCells([A, B], GRID).length, 6 * 3 - 8 - 1);
  assert.deepEqual(moveItem([A, B], "b", { x: 5, y: 2 })[1], { ...B, x: 5, y: 2 });
  assert.deepEqual(removeItem([A, B], "a"), [B]);
  const added = addItem([A, B], "system.wifi", { w: 1, h: 1 }, GRID);
  assert.deepEqual(added?.at(-1), { key: "wifi-1", widget: "system.wifi", x: 5, y: 0, w: 1, h: 1 });
  assert.equal(addItem(added ?? [], "system.wifi", { w: 1, h: 1 }, GRID)?.at(-1)?.key, "wifi-2", "编号不重复");
  assert.equal(addItem([A, B], "system.wifi", { w: 1, h: 1 }, GRID, { x: 4, y: 0 }), undefined, "指定的格子有人就不加");
});

test("右下角缩放：按目标尺寸吸附最近且不重叠的支持尺寸，单点循环切换", () => {
  const sizes = [
    { w: 1, h: 1 },
    { w: 2, h: 1 },
    { w: 2, h: 2 },
  ];
  // B 在 (4,0)，右侧有 1 列空位、下方有空位：往右下拖能直接变 2×2
  assert.deepEqual(pickResizeSize([A, B], B, sizes, 2.2, 1.9, GRID), { x: 4, y: 0, w: 2, h: 2 });
  // 如果 (5,0) 被占着，2×1 放不下，只能保持 1×1
  const C: HomeItem = { key: "c", widget: "system.focus", x: 5, y: 0, w: 1, h: 1 };
  assert.deepEqual(pickResizeSize([A, B, C], B, sizes, 2, 1, GRID), { x: 4, y: 0, w: 1, h: 1 });
  // 单点循环切换：1×1 → 2×1 → 2×2
  const next = nextResizeSize([A, B], B, sizes, GRID);
  assert.deepEqual(next, { x: 4, y: 0, w: 2, h: 1 });
  if (next) {
    const updated = resizeItem([A, B], "b", next);
    assert.equal(updated[1]?.w, 2);
  }
});
