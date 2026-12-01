import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHex } from "../../../server/src/contract/theme/color.ts";
import {
  CUSTOM_ID,
  customTheme,
  DEFAULT_CUSTOM,
  resolveTheme,
  THEMES,
} from "../../../server/src/contract/theme/themes.ts";
import { themeVars } from "./theme-vars.ts";

test("每个主题推出来的样式变量是同一套", () => {
  const keys = Object.keys(themeVars(THEMES[0] as (typeof THEMES)[number]));
  for (const theme of [...THEMES, customTheme(DEFAULT_CUSTOM)]) {
    assert.deepEqual(Object.keys(themeVars(theme)), keys);
  }
});

test("强调色亮的时候，压在上面的字用深色", () => {
  const light = themeVars(
    resolveTheme(CUSTOM_ID, { ...DEFAULT_CUSTOM, accent: "#ffee88" }),
  );
  const dark = themeVars(
    resolveTheme(CUSTOM_ID, { ...DEFAULT_CUSTOM, accent: "#2233aa" }),
  );
  assert.equal(light["--h-accent-ink"], "#0d0f1a");
  assert.equal(dark["--h-accent-ink"], "#ffffff");
});

test("圆角变量按主题的 radius 同步推导，危险色与浅深遮罩区分清晰", () => {
  const sharp = themeVars(resolveTheme("vscode", DEFAULT_CUSTOM));
  const soft = themeVars(resolveTheme("forest", DEFAULT_CUSTOM));
  const light = themeVars(resolveTheme("paper", DEFAULT_CUSTOM));
  assert.ok(
    Number.parseInt(sharp["--h-r-md"] ?? "0", 10) <
      Number.parseInt(soft["--h-r-md"] ?? "0", 10),
  );
  assert.ok(
    Number.parseInt(sharp["--h-slot-radius"] ?? "0", 10) <
      Number.parseInt(soft["--h-slot-radius"] ?? "0", 10),
  );
  assert.ok(parseHex(sharp["--h-danger"] ?? ""));
  assert.notEqual(sharp["--h-scrim"], light["--h-scrim"]);
});
