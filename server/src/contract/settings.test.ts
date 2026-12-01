import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_SETTINGS,
  MENU_WIDTH,
  patchSettings,
  readSettings,
} from "./settings.ts";
import { DEFAULT_CUSTOM } from "./theme/themes.ts";

test("坏的存盘退回默认值，不崩", () => {
  for (const raw of [
    null,
    undefined,
    3,
    "x",
    [],
    { appearance: 5 },
    { theme: "paper" },
  ]) {
    assert.deepEqual(readSettings(raw), DEFAULT_SETTINGS);
  }
});

test("存盘里能用的项收下，坏的项退回默认", () => {
  const read = readSettings({
    appearance: { mode: "dark", palette: "nope" },
    custom: { accent: "#123456", radius: "big" },
    language: "fr-FR",
    menu: { mode: "sideways", width: 240 },
  });
  assert.equal(read.appearance.mode, "dark");
  assert.equal(read.appearance.palette, DEFAULT_SETTINGS.appearance.palette);
  assert.equal(read.custom.accent, "#123456");
  assert.equal(read.custom.radius, DEFAULT_CUSTOM.radius);
  assert.equal(read.language, DEFAULT_SETTINGS.language);
  assert.equal(read.menu.mode, DEFAULT_SETTINGS.menu.mode);
  assert.equal(read.menu.width, 240);
});

test("明暗、方案、语言只认认识的", () => {
  const set = (patch: unknown) => patchSettings(DEFAULT_SETTINGS, patch);
  assert.equal(set({ appearance: { mode: "light" } }).appearance.mode, "light");
  assert.equal(set({ appearance: { mode: "dim" } }).appearance.mode, "system");
  assert.equal(
    set({ appearance: { palette: "forest" } }).appearance.palette,
    "forest",
  );
  assert.equal(
    set({ appearance: { palette: "custom" } }).appearance.palette,
    "custom",
  );
  assert.equal(
    set({ appearance: { palette: "midnight" } }).appearance.palette,
    "graphite",
  );
  assert.equal(set({ language: "en-US" }).language, "en-US");
  assert.equal(set({ language: "en" }).language, "system");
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
  assert.equal(
    patchSettings(DEFAULT_SETTINGS, { menu: { width: 3 } }).menu.width,
    MENU_WIDTH.min,
  );
  assert.equal(
    patchSettings(DEFAULT_SETTINGS, { menu: { width: 99999 } }).menu.width,
    MENU_WIDTH.max,
  );
  assert.equal(
    patchSettings(DEFAULT_SETTINGS, { menu: { width: 200.6 } }).menu.width,
    201,
  );
  const nan = patchSettings(DEFAULT_SETTINGS, { menu: { width: Number.NaN } });
  assert.equal(nan.menu.width, DEFAULT_SETTINGS.menu.width);
});

test("改一项不动别的项，也不改原来那份", () => {
  const before = structuredClone(DEFAULT_SETTINGS);
  const next = patchSettings(DEFAULT_SETTINGS, { menu: { mode: "hidden" } });
  assert.deepEqual(next.appearance, DEFAULT_SETTINGS.appearance);
  assert.deepEqual(next.custom, DEFAULT_SETTINGS.custom);
  assert.equal(next.language, DEFAULT_SETTINGS.language);
  assert.deepEqual(DEFAULT_SETTINGS, before);
});
