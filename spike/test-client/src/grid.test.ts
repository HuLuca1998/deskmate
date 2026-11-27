import assert from "node:assert/strict";
import { test } from "node:test";
import {
  backgroundRegion,
  clampGrid,
  GRID,
  GRID_LIMITS,
  isLight,
  MODULE_RADIUS,
  moduleRegions,
  pack,
  panelSize,
  parseHex,
  samplePlacements,
  span,
} from "./grid";

test("1×1 是 44×44，正好放一个按钮", () => {
  assert.equal(GRID.cell, 44);
  assert.equal(span(1), 44);
});

test("多格的跨度是格子加中间的间距", () => {
  assert.equal(span(2), 44 * 2 + GRID.gap);
  assert.equal(span(4), 44 * 4 + GRID.gap * 3);
});

test("面板大小由列数行数算出，列和行可以不等", () => {
  assert.deepEqual(panelSize(6, 2, 30), {
    width: GRID.pad * 2 + span(6),
    height: 30 + span(2) + GRID.pad,
  });
  assert.notDeepEqual(panelSize(6, 2, 30), panelSize(2, 6, 30));
});

test("面板不会比收起时的岛更窄", () => {
  assert.equal(panelSize(4, 1, 36, 240).width, 240);
  assert.ok(panelSize(6, 1, 36, 240).width > 240);
});

test("列数行数限制在允许的范围内", () => {
  assert.deepEqual(clampGrid(1, 0), {
    cols: GRID_LIMITS.minCols,
    rows: GRID_LIMITS.minRows,
  });
  assert.deepEqual(clampGrid(99, 99), {
    cols: GRID_LIMITS.maxCols,
    rows: GRID_LIMITS.maxRows,
  });
  assert.deepEqual(clampGrid(6.4, 2), { cols: 6, rows: 2 });
  assert.deepEqual(clampGrid(Number.NaN, 2), {
    cols: GRID_LIMITS.minCols,
    rows: 2,
  });
});

test("模块依次放进第一个放得下的位置，互不重叠", () => {
  const placed = pack(4, 2, [
    { kind: "a", w: 2, h: 1 },
    { kind: "b", w: 2, h: 2 },
    { kind: "c", w: 1, h: 1 },
  ]);
  assert.deepEqual(placed, [
    { kind: "a", w: 2, h: 1, x: 0, y: 0 },
    { kind: "b", w: 2, h: 2, x: 2, y: 0 },
    { kind: "c", w: 1, h: 1, x: 0, y: 1 },
  ]);
});

test("放不下的模块被跳过，不会挤出网格", () => {
  const placed = pack(4, 1, [
    { kind: "big", w: 4, h: 2 },
    { kind: "wide", w: 5, h: 1 },
    { kind: "ok", w: 4, h: 1 },
    { kind: "late", w: 1, h: 1 },
  ]);
  assert.deepEqual(
    placed.map((p) => p.kind),
    ["ok"],
  );
});

test("占位模块正好铺满任何允许的网格，没有重叠也没有越界", () => {
  for (let cols = GRID_LIMITS.minCols; cols <= GRID_LIMITS.maxCols; cols++) {
    for (let rows = GRID_LIMITS.minRows; rows <= GRID_LIMITS.maxRows; rows++) {
      const cells = new Set<string>();
      for (const p of samplePlacements(cols, rows)) {
        assert.ok(p.x + p.w <= cols && p.y + p.h <= rows);
        for (let dy = 0; dy < p.h; dy++) {
          for (let dx = 0; dx < p.w; dx++) {
            const k = `${p.x + dx},${p.y + dy}`;
            assert.ok(!cells.has(k), `${cols}×${rows} 在 ${k} 重叠`);
            cells.add(k);
          }
        }
      }
      assert.equal(cells.size, cols * rows);
    }
  }
});

test("任何网格里都至少有两个 1×1 的按钮", () => {
  for (const [cols, rows] of [
    [4, 1],
    [4, 2],
    [6, 2],
    [10, 6],
  ] as const) {
    const buttons = samplePlacements(cols, rows).filter(
      (p) => p.kind === "button",
    );
    assert.ok(buttons.length >= 2, `${cols}×${rows}`);
  }
});

test("玻璃块的位置和模块一格不差", () => {
  const panel = { x: 24, y: 0, width: GRID.pad * 2 + span(6) };
  const regions = moduleRegions(
    [
      { kind: "pr", w: 2, h: 1, x: 0, y: 0 },
      { kind: "button", w: 1, h: 1, x: 2, y: 0 },
      { kind: "todo", w: 4, h: 2, x: 2, y: 1 },
    ],
    6,
    panel,
    30,
  );
  const left = 24 + GRID.pad;
  const top = 30 + GRID.pad;
  const step = GRID.cell + GRID.gap;
  assert.deepEqual(regions, [
    { x: left, y: top, width: span(2), height: 44, radius: MODULE_RADIUS },
    { x: left + 2 * step, y: top, width: 44, height: 44, radius: 22 },
    {
      x: left + 2 * step,
      y: top + step,
      width: span(4),
      height: span(2),
      radius: MODULE_RADIUS,
    },
  ]);
});

test("面板比网格宽时，玻璃块跟着网格一起居中", () => {
  const panel = { x: 24, y: 0, width: 240 };
  const [first] = moduleRegions(
    [{ kind: "button", w: 1, h: 1, x: 0, y: 0 }],
    4,
    panel,
    36,
  );
  assert.equal(first?.x, 24 + (240 - span(4)) / 2);
});

test("空位不垫玻璃", () => {
  const regions = moduleRegions(
    [
      { kind: "empty", w: 1, h: 1, x: 0, y: 0 },
      { kind: "button", w: 1, h: 1, x: 1, y: 0 },
    ],
    4,
    { x: 0, y: 0, width: GRID.pad * 2 + span(4) },
    30,
  );
  assert.equal(regions.length, 1);
});

test("颜色只认 #rrggbb", () => {
  assert.deepEqual(parseHex("#ff0000"), [1, 0, 0]);
  assert.deepEqual(parseHex("#000000"), [0, 0, 0]);
  assert.equal(parseHex("red"), undefined);
  assert.equal(parseHex("#fff"), undefined);
});

test("浅色背景和深色背景分得开", () => {
  assert.equal(isLight("#ffffff"), true);
  assert.equal(isLight("#f2f2f7"), true);
  assert.equal(isLight("#000000"), false);
  assert.equal(isLight("#2b2b2e"), false);
  assert.equal(isLight("不是颜色"), false);
});

test("面板背景色块盖住整块面板，只圆下面两个角", () => {
  const panel = { x: 24, y: 0, width: 328, height: 138 };
  assert.deepEqual(backgroundRegion(panel, "#ffffff"), {
    x: 24,
    y: 0,
    width: 328,
    height: 138 + GRID.pad,
    radius: 26,
    fill: [1, 1, 1, 1],
    bottomOnly: true,
  });
  assert.equal(backgroundRegion(panel, "透明"), undefined);
});
