import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addModule,
  backgroundRegion,
  canPlace,
  cellAt,
  clampGrid,
  emptyCells,
  firstFree,
  GRID,
  GRID_LIMITS,
  isLight,
  MODULE_RADIUS,
  moduleRegions,
  moveModule,
  nextId,
  type Placed,
  pack,
  panelSize,
  parseHex,
  refit,
  removeModule,
  span,
} from "./grid";

const placed = (
  id: string,
  x: number,
  y: number,
  w = 1,
  h = 1,
  kind = "k",
): Placed => ({ id, kind, x, y, w, h });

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

test("出界的位置放不了", () => {
  const item = { w: 2, h: 1 };
  assert.equal(canPlace([], item, 0, 0, 4, 2), true);
  assert.equal(canPlace([], item, 2, 1, 4, 2), true);
  assert.equal(canPlace([], item, 3, 0, 4, 2), false);
  assert.equal(canPlace([], item, 0, 2, 4, 2), false);
  assert.equal(canPlace([], item, -1, 0, 4, 2), false);
  assert.equal(canPlace([], item, 0.5, 0, 4, 2), false);
});

test("压到别的模块的位置放不了，挨着就可以", () => {
  const layout = [placed("a", 1, 0, 2, 2)];
  assert.equal(canPlace(layout, { w: 1, h: 1 }, 0, 0, 4, 2), true);
  assert.equal(canPlace(layout, { w: 1, h: 1 }, 3, 1, 4, 2), true);
  assert.equal(canPlace(layout, { w: 1, h: 1 }, 1, 0, 4, 2), false);
  assert.equal(canPlace(layout, { w: 2, h: 1 }, 0, 1, 4, 2), false);
});

test("挪动时不和原位置的自己冲突", () => {
  const layout = [placed("a", 0, 0, 2, 1)];
  assert.equal(canPlace(layout, { w: 2, h: 1 }, 1, 0, 4, 1), false);
  assert.equal(canPlace(layout, { w: 2, h: 1 }, 1, 0, 4, 1, "a"), true);
});

test("第一个空位从上到下、从左到右找", () => {
  const layout = [placed("a", 0, 0, 3, 1)];
  assert.deepEqual(firstFree(layout, { w: 1, h: 1 }, 4, 2), { x: 3, y: 0 });
  assert.deepEqual(firstFree(layout, { w: 2, h: 1 }, 4, 2), { x: 0, y: 1 });
  assert.equal(firstFree(layout, { w: 4, h: 2 }, 4, 2), undefined);
});

test("添加：不指定位置就放到第一个空位，编号不重复", () => {
  const spec = { kind: "dnd", w: 1, h: 1 };
  const one = addModule([], spec, 4, 1);
  assert.deepEqual(one, [{ id: "dnd-1", kind: "dnd", w: 1, h: 1, x: 0, y: 0 }]);
  const two = addModule(one ?? [], spec, 4, 1);
  assert.deepEqual(two?.[1], {
    id: "dnd-2",
    kind: "dnd",
    w: 1,
    h: 1,
    x: 1,
    y: 0,
  });
});

test("添加：指定的位置被占了或放不下，布局不变", () => {
  const layout = [placed("a", 0, 0, 2, 1)];
  const spec = { kind: "pr", w: 2, h: 1 };
  assert.equal(addModule(layout, spec, 4, 1, { x: 1, y: 0 }), undefined);
  assert.equal(addModule(layout, spec, 4, 1, { x: 3, y: 0 }), undefined);
  assert.equal(addModule(layout, spec, 4, 1, { x: 2, y: 0 })?.length, 2);
  assert.equal(addModule(layout, { kind: "big", w: 4, h: 2 }, 4, 1), undefined);
});

test("挪动：只改被挪的那个，挪不过去时布局不变", () => {
  const layout = [placed("a", 0, 0, 2, 1), placed("b", 2, 0)];
  const moved = moveModule(layout, "b", 3, 0, 4, 1);
  assert.deepEqual(moved, [placed("a", 0, 0, 2, 1), placed("b", 3, 0)]);
  assert.equal(moveModule(layout, "b", 1, 0, 4, 1), undefined);
  assert.equal(moveModule(layout, "b", 4, 0, 4, 1), undefined);
  assert.equal(moveModule(layout, "不存在", 3, 0, 4, 1), undefined);
  assert.deepEqual(layout[1], placed("b", 2, 0));
});

test("删除：只拿掉指定的那个", () => {
  const layout = [placed("a", 0, 0), placed("b", 1, 0)];
  assert.deepEqual(removeModule(layout, "a"), [placed("b", 1, 0)]);
  assert.deepEqual(removeModule(layout, "不存在"), layout);
});

test("网格缩小后：放得下的留在原地，出界的挪到空位，实在放不下才拿掉", () => {
  const layout = [
    placed("stay", 0, 0, 2, 1),
    placed("moves", 5, 0),
    placed("gone", 2, 1, 4, 1),
  ];
  const result = refit(layout, 4, 1);
  assert.deepEqual(result, [placed("stay", 0, 0, 2, 1), placed("moves", 2, 0)]);
});

test("网格放大后布局原样保留", () => {
  const layout = [placed("a", 0, 0, 2, 1), placed("b", 3, 1)];
  assert.deepEqual(refit(layout, 10, 6), layout);
});

test("依次放进空网格，放不下的跳过，结果互不重叠", () => {
  const layout = pack(4, 2, [
    { kind: "a", w: 2, h: 1 },
    { kind: "b", w: 2, h: 2 },
    { kind: "huge", w: 5, h: 1 },
    { kind: "c", w: 1, h: 1 },
  ]);
  assert.deepEqual(
    layout.map((p) => [p.kind, p.x, p.y]),
    [
      ["a", 0, 0],
      ["b", 2, 0],
      ["c", 0, 1],
    ],
  );
});

test("空格子数等于总格数减去被占的", () => {
  const layout = [placed("a", 0, 0, 2, 2), placed("b", 3, 0)];
  assert.equal(emptyCells(layout, 4, 2).length, 8 - 4 - 1);
  assert.deepEqual(emptyCells([placed("a", 0, 0, 4, 1)], 4, 1), []);
});

test("编号跳过已经用掉的", () => {
  const layout = [placed("dnd-1", 0, 0), placed("dnd-3", 1, 0)];
  assert.equal(nextId(layout, "dnd"), "dnd-2");
  assert.equal(nextId([], "pr"), "pr-1");
});

test("指针位置换算成格子，间距归给左边和上边那一格", () => {
  const step = GRID.cell + GRID.gap;
  assert.deepEqual(cellAt(0, 0), { x: 0, y: 0 });
  assert.deepEqual(cellAt(step - 1, 0), { x: 0, y: 0 });
  assert.deepEqual(cellAt(step, step * 2 + 5), { x: 1, y: 2 });
  assert.deepEqual(cellAt(-1, -1), { x: -1, y: -1 });
});

test("玻璃块的位置和模块一格不差，1×1 是正圆", () => {
  const panel = { x: 24, y: 0, width: GRID.pad * 2 + span(6) };
  const regions = moduleRegions(
    [placed("a", 0, 0, 2, 1), placed("b", 2, 0), placed("c", 2, 1, 4, 2)],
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
  const [first] = moduleRegions(
    [placed("a", 0, 0)],
    4,
    { x: 24, y: 0, width: 240 },
    36,
  );
  assert.equal(first?.x, 24 + (240 - span(4)) / 2);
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
