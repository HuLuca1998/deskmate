import assert from "node:assert/strict";
import { test } from "node:test";
import { MENU_WIDTH } from "../../../../server/src/contract/settings.ts";
import { MENU_RAIL, menuMax, menuWidthFor, nextMenuMode } from "./menu.ts";

test("图标加文字那一档最宽占窗口宽度的 20%", () => {
  assert.equal(menuMax(1500), 300);
  assert.equal(menuWidthFor("full", 400, 1500), 300);
  assert.equal(menuWidthFor("full", 220, 1500), 220);
});

test("窗口很窄时，上限不比最小宽度还小", () => {
  assert.equal(menuMax(500), MENU_WIDTH.min);
  assert.equal(menuWidthFor("full", 300, 500), MENU_WIDTH.min);
  assert.equal(menuWidthFor("full", 10, 1500), MENU_WIDTH.min);
});

test("只有图标那一档宽度固定，隐藏是 0", () => {
  assert.equal(menuWidthFor("icons", 300, 1500), MENU_RAIL);
  assert.equal(menuWidthFor("hidden", 300, 1500), 0);
});

test("三档轮着换", () => {
  assert.equal(nextMenuMode("full"), "icons");
  assert.equal(nextMenuMode("icons"), "hidden");
  assert.equal(nextMenuMode("hidden"), "full");
});
