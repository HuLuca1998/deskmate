import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_CUSTOM } from "../theme/themes.ts";
import {
  DEFAULT_SETTINGS,
  MENU_WIDTH,
  patchSettings,
  readSettings,
} from "./settings.ts";

test("坏的存盘退回默认值，不崩", () => {
  for (const raw of [null, undefined, 3, "x", [], { theme: 5 }]) {
    assert.deepEqual(readSettings(raw), DEFAULT_SETTINGS);
  }
});

test("存盘里能用的项收下，坏的项退回默认", () => {
  const read = readSettings({
    theme: "paper",
    custom: { accent: "#123456", radius: "big" },
    menu: { mode: "sideways", width: 240 },
  });
  assert.equal(read.theme, "paper");
  assert.equal(read.custom.accent, "#123456");
  assert.equal(read.custom.radius, DEFAULT_CUSTOM.radius);
  assert.equal(read.menu.mode, DEFAULT_SETTINGS.menu.mode);
  assert.equal(read.menu.width, 240);
});

test("不认识的主题不收", () => {
  const next = patchSettings(DEFAULT_SETTINGS, { theme: "nope" });
  assert.equal(next.theme, DEFAULT_SETTINGS.theme);
  assert.equal(
    patchSettings(DEFAULT_SETTINGS, { theme: "custom" }).theme,
    "custom",
  );
});

test("菜单三档只认这三个；宽度夹在范围里并取整", () => {
  assert.equal(
    patchSettings(DEFAULT_SETTINGS, { menu: { mode: "icons" } }).menu.mode,
    "icons",
  );
  assert.equal(
    patchSettings(DEFAULT_SETTINGS, { menu: { mode: "wide" } }).menu.mode,
    "full",
  );
  const narrow = patchSettings(DEFAULT_SETTINGS, { menu: { width: 3 } });
  assert.equal(narrow.menu.width, MENU_WIDTH.min);
  const wide = patchSettings(DEFAULT_SETTINGS, { menu: { width: 99999 } });
  assert.equal(wide.menu.width, MENU_WIDTH.max);
  const odd = patchSettings(DEFAULT_SETTINGS, { menu: { width: 200.6 } });
  assert.equal(odd.menu.width, 201);
  const nan = patchSettings(DEFAULT_SETTINGS, { menu: { width: Number.NaN } });
  assert.equal(nan.menu.width, DEFAULT_SETTINGS.menu.width);
});

test("改一项不动别的项，也不改原来那份", () => {
  const before = structuredClone(DEFAULT_SETTINGS);
  const next = patchSettings(DEFAULT_SETTINGS, { menu: { mode: "hidden" } });
  assert.equal(next.theme, DEFAULT_SETTINGS.theme);
  assert.deepEqual(next.custom, DEFAULT_SETTINGS.custom);
  assert.deepEqual(DEFAULT_SETTINGS, before);
});
