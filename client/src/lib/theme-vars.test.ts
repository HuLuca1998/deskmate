import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHex } from "../../../server/src/contract/theme/color.ts";
import {
  CUSTOM_ID,
  customTheme,
  DEFAULT_CUSTOM,
  PALETTES,
  resolveTheme,
} from "../../../server/src/contract/theme/themes.ts";
import { themeVars } from "./theme-vars.ts";

const all = () => [
  ...PALETTES.flatMap((p) => (["dark", "light"] as const).map((s) => resolveTheme(p.id, s, DEFAULT_CUSTOM))),
  customTheme(DEFAULT_CUSTOM, "dark"),
  customTheme(DEFAULT_CUSTOM, "light"),
];

test("每个方案、每种明暗推出来的变量是同一套，且有 shadcn 要的那几个", () => {
  const themes = all();
  assert.ok(themes.length > 2);
  const keys = Object.keys(themeVars(themes[0] as (typeof themes)[number]));
  for (const name of [
    "--background",
    "--foreground",
    "--card",
    "--primary",
    "--muted-foreground",
    "--border",
    "--ring",
    "--radius",
    "--sidebar",
  ]) {
    assert.ok(keys.includes(name), name);
  }
  for (const theme of themes) assert.deepEqual(Object.keys(themeVars(theme)), keys);
});

test("强调色亮的时候，压在上面的字用深色", () => {
  const light = themeVars(resolveTheme(CUSTOM_ID, "dark", { ...DEFAULT_CUSTOM, accent: "#ffee88" }));
  const dark = themeVars(resolveTheme(CUSTOM_ID, "dark", { ...DEFAULT_CUSTOM, accent: "#2233aa" }));
  assert.equal(light["--primary-foreground"], "#0d0f1a");
  assert.equal(dark["--primary-foreground"], "#ffffff");
});

test("圆角按方案的 radius 推，夹在范围里；菜单用平的窗口底色", () => {
  const sharp = themeVars(resolveTheme("vscode", "dark", DEFAULT_CUSTOM));
  const soft = themeVars(resolveTheme("forest", "dark", DEFAULT_CUSTOM));
  const px = (v: string | undefined) => Number.parseInt(v ?? "0", 10);
  assert.ok(px(sharp["--radius"]) < px(soft["--radius"]));
  assert.ok(px(sharp["--tile-radius"]) < px(soft["--tile-radius"]));
  assert.ok(px(sharp["--radius"]) >= 6 && px(soft["--radius"]) <= 14);
  assert.ok(parseHex(soft["--sidebar"] ?? ""), "菜单底色是一个纯色，不是渐变");
});
