import assert from "node:assert/strict";
import { test } from "node:test";
import { matches, type SettingItem } from "./sections.ts";

const item: SettingItem = {
  id: "menu",
  name: "settings:menu.name",
  note: "settings:menu.note",
  control: () => null,
};
// 假的翻译：键 → 文字，带上参数
const words: Record<string, string> = {
  "settings:menu.name": "菜单",
  "settings:menu.note": "三档：图标加文字、只有图标、隐藏。VS Code 风格",
};
const t = (key: string) => words[key] ?? key;

test("搜索：翻译后的名字或说明里有这个词就算", () => {
  assert.ok(matches(item, "菜单", t));
  assert.ok(matches(item, "图标", t));
  assert.ok(!matches(item, "主题", t));
  assert.ok(!matches(item, "settings:menu", t), "搜的是翻译后的字，不是键");
});

test("搜索：空的和只有空格的不筛；不分大小写", () => {
  assert.ok(matches(item, "", t));
  assert.ok(matches(item, "   ", t));
  assert.ok(matches(item, "vs code", t));
});
