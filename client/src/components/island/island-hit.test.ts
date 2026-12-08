import assert from "node:assert/strict";
import { test } from "node:test";
import type { IslandLayout } from "../../../../server/src/contract/island.ts";
import { islandHit, isPainted } from "./island-hit.ts";

// 刘海 200..400 × 0..30；常驻行 100..500 × 0..80；展开的面板 100..500 × 0..300
const layout = {
  rest: { x: 200, y: 0, width: 200, height: 30 },
  pinnedPanel: { x: 100, y: 0, width: 400, height: 80 },
  panel: { x: 100, y: 0, width: 400, height: 300 },
} as IslandLayout;

const hit = (x: number, y: number, o: { open?: boolean; solid?: boolean; painted?: boolean } = {}) => {
  let asked = 0;
  const got = islandHit({
    open: o.open ?? false,
    layout,
    solidPinned: o.solid ?? false,
    x,
    y,
    painted: () => {
      asked++;
      return o.painted ?? false;
    },
  });
  return { got, asked };
};

test("收起：只有黑色刘海展开；常驻行里画出来的组件能点不展开，空隙和隐藏的歌词穿透", () => {
  assert.deepEqual(hit(300, 10), { got: "island", asked: 0 }, "刘海展开，不用查 DOM");
  assert.equal(hit(150, 50, { painted: true }).got, "pinned", "常驻的歌词：能点，但不展开（product.md 第 102 条）");
  assert.equal(hit(300, 50, { painted: true }).got, "pinned", "刘海正下方的歌词也不展开");
  assert.equal(hit(150, 50, { painted: false }).got, "none", "组件之间的空隙、透明隐藏的歌词");
  assert.deepEqual(hit(150, 200, { painted: true }), { got: "none", asked: 0 }, "常驻行外面不查也不算");
  assert.equal(hit(150, 50, { solid: true }).got, "pinned", "常驻行垫着整块底色：整行能点，也不展开");
});

test("没有常驻行：收起时只有刘海；展开时整个面板都算", () => {
  const bare = { ...layout, pinnedPanel: undefined } as IslandLayout;
  assert.equal(
    islandHit({ open: false, layout: bare, solidPinned: false, x: 150, y: 50, painted: () => true }),
    "none",
  );
  assert.equal(hit(150, 250, { open: true }).got, "island", "展开时面板里的空白也算（挪来挪去不收起）");
  assert.equal(hit(150, 50, { open: true, painted: true }).got, "island", "展开后挪到常驻的歌词上不收起");
  assert.equal(hit(50, 50, { open: true }).got, "none");
});

test("isPainted：组件格的外壳和撑满的空壳不算，里面的内容算", () => {
  const tile = { closest: () => tile, hasAttribute: () => false };
  const body = { closest: () => tile, hasAttribute: (n: string) => n === "data-tile-body" };
  const content = { closest: () => tile, hasAttribute: () => false };
  const gap = { closest: () => null, hasAttribute: () => false };
  assert.equal(isPainted(content), true);
  assert.equal(isPainted(tile), false, "外壳");
  assert.equal(isPainted(body), false, "隐藏的歌词什么都不画，鼠标落在空壳上");
  assert.equal(isPainted(gap), false, "格子之间");
  assert.equal(isPainted(null), false);
});
