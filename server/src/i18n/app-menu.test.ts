import assert from "node:assert/strict";
import { test } from "node:test";
import { APP_MENU_LABELS, menuLabels } from "./app-menu.ts";

test("应用菜单中英两份的键一一对上，都填了", () => {
  const zh = Object.keys(APP_MENU_LABELS["zh-CN"]).sort();
  assert.deepEqual(Object.keys(APP_MENU_LABELS["en-US"]).sort(), zh);
  for (const lang of ["zh-CN", "en-US"] as const) {
    for (const [k, v] of Object.entries(APP_MENU_LABELS[lang]))
      assert.ok(v.length > 0, `${lang}.${k}`);
  }
});

test("选了哪种用哪种；跟随系统时中文系统用中文，别的用英文", () => {
  assert.equal(menuLabels("en-US", "zh-CN").edit, "Edit");
  assert.equal(menuLabels("zh-CN", "en-US").edit, "编辑");
  assert.equal(menuLabels("system", "zh-Hans").edit, "编辑");
  assert.equal(menuLabels("system", "fr").edit, "Edit");
});
