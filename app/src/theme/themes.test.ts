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
import { themeVars } from "./vars.ts";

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

test("每个主题推出来的样式变量是同一套", () => {
  const keys = Object.keys(themeVars(THEMES[0] as (typeof THEMES)[number]));
  for (const theme of [...THEMES, customTheme(DEFAULT_CUSTOM)]) {
    assert.deepEqual(Object.keys(themeVars(theme)), keys);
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

test("对比度：黑白是 21，同色是 1", () => {
  assert.equal(Math.round(contrast("#000000", "#ffffff")), 21);
  assert.equal(contrast("#123456", "#123456"), 1);
});
