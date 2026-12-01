import assert from "node:assert/strict";
import { test } from "node:test";
import { contrast, mix, parseHex } from "./color.ts";
import {
  type Colors,
  CUSTOM_ID,
  customTheme,
  DEFAULT_CUSTOM,
  isPaletteId,
  PALETTES,
  patchCustom,
  resolveTheme,
  type Scheme,
} from "./themes.ts";

const SCHEMES: Scheme[] = ["dark", "light"];
const FIELDS: (keyof Colors)[] = [
  "bg",
  "panel",
  "tile",
  "text",
  "muted",
  "accent",
  "ok",
  "warn",
  "danger",
];

test("内置方案不少于五个，编号不重复", () => {
  assert.ok(PALETTES.length >= 5);
  assert.equal(new Set(PALETTES.map((p) => p.id)).size, PALETTES.length);
});

test("每个方案深浅两套都填全了，颜色都是合法的十六进制色", () => {
  for (const palette of PALETTES) {
    for (const scheme of SCHEMES) {
      for (const key of FIELDS) {
        assert.ok(
          parseHex(palette[scheme][key]),
          `${palette.id}.${scheme}.${key}`,
        );
      }
    }
  }
});

test("认得内置方案和自定义，不认别的", () => {
  assert.ok(isPaletteId("vscode"));
  assert.ok(isPaletteId(CUSTOM_ID));
  assert.ok(!isPaletteId("nope"));
  assert.ok(!isPaletteId(3));
});

test("方案 + 明暗 → 整套颜色；认不出的方案退回第一个", () => {
  const forestLight = resolveTheme("forest", "light", DEFAULT_CUSTOM);
  assert.equal(forestLight.scheme, "light");
  assert.equal(
    forestLight.panel,
    PALETTES.find((p) => p.id === "forest")?.light.panel,
  );
  assert.equal(
    resolveTheme("nope", "dark", DEFAULT_CUSTOM).id,
    PALETTES[0]?.id,
  );
  const custom = resolveTheme(CUSTOM_ID, "dark", {
    ...DEFAULT_CUSTOM,
    accent: "#ff0000",
  });
  assert.equal(custom.accent, "#ff0000");
  assert.equal(custom.bg, DEFAULT_CUSTOM.dark.bg);
  assert.equal(
    resolveTheme(CUSTOM_ID, "light", DEFAULT_CUSTOM).bg,
    DEFAULT_CUSTOM.light.bg,
  );
});

test("自定义只收检查过的值", () => {
  const next = patchCustom(DEFAULT_CUSTOM, {
    accent: 5,
    radius: 99,
    dark: { bg: "#ABCDEF", panel: "red" },
    light: "x",
  });
  assert.equal(next.accent, DEFAULT_CUSTOM.accent);
  assert.equal(next.radius, 22);
  assert.equal(next.dark.bg, "#abcdef");
  assert.equal(next.dark.panel, DEFAULT_CUSTOM.dark.panel);
  assert.deepEqual(next.light, DEFAULT_CUSTOM.light);
  assert.deepEqual(patchCustom(DEFAULT_CUSTOM, "x"), DEFAULT_CUSTOM);
});

test("混色：一半黑一半白是中灰", () => {
  assert.equal(mix("#000000", "#ffffff", 0.5), "#808080");
  assert.equal(mix("#123456", "#ffffff", 0), "#123456");
});

test("每个方案深浅两套的正文和次要小字，对面板底和组件底的对比度都 ≥ 4.5", () => {
  const themes = [
    ...PALETTES.flatMap((p) =>
      SCHEMES.map((s) => resolveTheme(p.id, s, DEFAULT_CUSTOM)),
    ),
    ...SCHEMES.map((s) => customTheme(DEFAULT_CUSTOM, s)),
  ];
  assert.equal(themes.length, (PALETTES.length + 1) * 2);
  for (const theme of themes) {
    for (const ink of ["text", "muted"] as const) {
      for (const ground of ["panel", "tile"] as const) {
        const ratio = contrast(theme[ink], theme[ground]);
        assert.ok(
          ratio >= 4.5,
          `${theme.id}/${theme.scheme} ${ink}/${ground} = ${ratio.toFixed(2)}`,
        );
      }
    }
  }
});

test("对比度：黑白是 21，同色是 1", () => {
  assert.equal(Math.round(contrast("#000000", "#ffffff")), 21);
  assert.equal(contrast("#123456", "#123456"), 1);
});
