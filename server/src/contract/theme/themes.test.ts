import assert from "node:assert/strict";
import { test } from "node:test";
import { contrast, mix, parseHex } from "./color.ts";
import {
  CUSTOM_BASES,
  CUSTOM_ID,
  customTheme,
  DEFAULT_CUSTOM,
  isThemeId,
  patchCustom,
  resolveTheme,
  THEMES,
} from "./themes.ts";

test("内置主题不少于五个、至少一个浅色，名字和编号都不重复", () => {
  assert.ok(THEMES.length >= 5);
  assert.equal(THEMES.filter((t) => t.scheme === "light").length >= 1, true);
  assert.equal(new Set(THEMES.map((t) => t.id)).size, THEMES.length);
  assert.equal(new Set(THEMES.map((t) => t.name)).size, THEMES.length);
});

test("每个主题的颜色都是合法的十六进制色", () => {
  for (const theme of THEMES) {
    for (const key of [
      "bg",
      "panel",
      "tile",
      "text",
      "muted",
      "accent",
      "ok",
      "warn",
      "danger",
    ] as const) {
      assert.ok(parseHex(theme[key]), `${theme.id}.${key}`);
    }
  }
});

test("认得内置主题和自定义，不认别的", () => {
  assert.ok(isThemeId("vscode"));
  assert.ok(isThemeId(CUSTOM_ID));
  assert.ok(!isThemeId("nope"));
  assert.ok(!isThemeId(3));
});

test("找不到的主题退回第一个；自定义用用户调的颜色", () => {
  assert.equal(resolveTheme("nope", DEFAULT_CUSTOM).id, THEMES[0]?.id);
  const custom = resolveTheme(CUSTOM_ID, {
    ...DEFAULT_CUSTOM,
    accent: "#ff0000",
  });
  assert.equal(custom.accent, "#ff0000");
});

test("自定义主题只收检查过的值", () => {
  const next = patchCustom(DEFAULT_CUSTOM, {
    scheme: "light",
    bg: "#ABCDEF",
    panel: "red",
    accent: 5,
    radius: 99,
  });
  assert.equal(next.scheme, "light");
  assert.equal(next.bg, "#abcdef");
  assert.equal(next.panel, DEFAULT_CUSTOM.panel);
  assert.equal(next.accent, DEFAULT_CUSTOM.accent);
  assert.equal(next.radius, 22);
  assert.deepEqual(patchCustom(DEFAULT_CUSTOM, "x"), DEFAULT_CUSTOM);
});

test("混色：一半黑一半白是中灰", () => {
  assert.equal(mix("#000000", "#ffffff", 0.5), "#808080");
  assert.equal(mix("#123456", "#ffffff", 0), "#123456");
});

test("每个主题的正文和次要小字，对面板底和组件底的对比度都 ≥ 4.5", () => {
  const themes = [
    ...THEMES,
    customTheme(DEFAULT_CUSTOM),
    customTheme({ ...DEFAULT_CUSTOM, scheme: "light", ...CUSTOM_BASES.light }),
    customTheme({ ...DEFAULT_CUSTOM, scheme: "dark", ...CUSTOM_BASES.dark }),
  ];
  for (const theme of themes) {
    for (const ink of ["text", "muted"] as const) {
      for (const ground of ["panel", "tile"] as const) {
        const ratio = contrast(theme[ink], theme[ground]);
        assert.ok(
          ratio >= 4.5,
          `${theme.id} ${ink}/${ground} = ${ratio.toFixed(2)}`,
        );
      }
    }
  }
});

test("对比度：黑白是 21，同色是 1", () => {
  assert.equal(Math.round(contrast("#000000", "#ffffff")), 21);
  assert.equal(contrast("#123456", "#123456"), 1);
});
