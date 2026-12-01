import assert from "node:assert/strict";
import { test } from "node:test";
import { matches, type SettingItem } from "./sections.ts";

const item: SettingItem = {
  id: "menu",
  name: "菜单",
  note: "三档：图标加文字、只有图标、隐藏。",
  control: () => null,
};

test("搜索：名字或说明里有这个词就算", () => {
  assert.ok(matches(item, "菜单"));
  assert.ok(matches(item, "图标"));
  assert.ok(!matches(item, "主题"));
});

test("搜索：空的和只有空格的不筛；不分大小写", () => {
  assert.ok(matches(item, ""));
  assert.ok(matches(item, "   "));
  assert.ok(matches({ ...item, note: "VS Code 风格" }, "vs code"));
});
