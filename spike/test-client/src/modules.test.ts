import assert from "node:assert/strict";
import { test } from "node:test";
import { canPlace, GRID_LIMITS } from "./grid";
import { CATALOG, findEntry, sampleLayout, validateLayout } from "./modules";

test("模块库里种类不重复，1×1 的都是按钮", () => {
  const kinds = CATALOG.map((entry) => entry.kind);
  assert.equal(new Set(kinds).size, kinds.length);
  for (const entry of CATALOG) {
    if (entry.w === 1 && entry.h === 1) assert.equal(entry.shape, "button");
    if (entry.shape === "button") assert.deepEqual([entry.w, entry.h], [1, 1]);
  }
});

test("默认布局在任何允许的网格里都不出界、不重叠", () => {
  for (let cols = GRID_LIMITS.minCols; cols <= GRID_LIMITS.maxCols; cols++) {
    for (let rows = GRID_LIMITS.minRows; rows <= GRID_LIMITS.maxRows; rows++) {
      const layout = sampleLayout(cols, rows);
      assert.ok(layout.length > 0, `${cols}×${rows} 是空的`);
      layout.forEach((p, i) => {
        assert.ok(
          canPlace(layout.slice(0, i), p, p.x, p.y, cols, rows),
          `${cols}×${rows} 的 ${p.id} 放错了`,
        );
      });
    }
  }
});

test("最小的网格里默认布局也有 1×1 的按钮", () => {
  const layout = sampleLayout(GRID_LIMITS.minCols, GRID_LIMITS.minRows);
  assert.ok(layout.some((p) => p.w === 1 && p.h === 1));
});

test("校验：站得住的模块原样留下", () => {
  const layout = sampleLayout(6, 2);
  assert.deepEqual(validateLayout(layout, 6, 2), layout);
});

test("校验：不认识的种类、出界的、重叠的、编号重复的都拿掉", () => {
  const dnd = findEntry("dnd");
  assert.ok(dnd);
  const result = validateLayout(
    [
      { id: "a", kind: "dnd", x: 0, y: 0 },
      { id: "b", kind: "没有这种模块", x: 1, y: 0 },
      { id: "c", kind: "dnd", x: 9, y: 0 },
      { id: "d", kind: "dnd", x: 0, y: 0 },
      { id: "a", kind: "dnd", x: 2, y: 0 },
      { id: "e", kind: "pr", x: 2, y: 0 },
      "不是对象",
      null,
    ],
    4,
    1,
  );
  assert.deepEqual(
    result.map((p) => p.id),
    ["a", "e"],
  );
});

test("校验：大小以模块库为准，不信外面传进来的", () => {
  const [only] = validateLayout(
    [{ id: "a", kind: "pr", x: 0, y: 0, w: 9, h: 9 }],
    4,
    1,
  );
  assert.deepEqual([only?.w, only?.h], [2, 1]);
});

test("校验：不是数组就当成空布局", () => {
  assert.deepEqual(validateLayout(undefined, 6, 2), []);
  assert.deepEqual(validateLayout({ a: 1 }, 6, 2), []);
});
