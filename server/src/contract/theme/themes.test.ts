import assert from "node:assert/strict";
import { test } from "node:test";
import {
  contrast,
  ensureContrast,
  fromOklch,
  mix,
  mixOklch,
  oklch,
  parseHex,
  pickInk,
} from "./color.ts";
import {
  type Colors,
  CUSTOM_ID,
  type CustomTheme,
  customTheme,
  DEFAULT_CUSTOM,
  isPaletteId,
  PALETTES,
  patchCustom,
  resolveTheme,
  type Scheme,
  surfaceStepMin,
  THEME_RULES,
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
  "info",
];

const allThemes = () => [
  ...PALETTES.flatMap((p) =>
    SCHEMES.map((s) => resolveTheme(p.id, s, DEFAULT_CUSTOM)),
  ),
  ...SCHEMES.map((s) => customTheme(DEFAULT_CUSTOM, s)),
];

test("内置方案不少于五个，编号不重复", () => {
  assert.ok(PALETTES.length >= 5);
  assert.equal(new Set(PALETTES.map((p) => p.id)).size, PALETTES.length);
});

test("每个方案深浅两套都填全了，颜色都是合法的十六进制色", () => {
  assert.ok(PALETTES.length > 0);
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
  assert.ok(isPaletteId("zinc"));
  assert.ok(isPaletteId(CUSTOM_ID));
  assert.ok(!isPaletteId("nope"));
  assert.ok(!isPaletteId(3));
});

test("方案 + 明暗 → 整套颜色；认不出的方案退回第一个", () => {
  const forestLight = resolveTheme("stone", "light", DEFAULT_CUSTOM);
  assert.equal(forestLight.scheme, "light");
  assert.equal(
    forestLight.panel,
    PALETTES.find((p) => p.id === "stone")?.light.panel,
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

test("混色与 OKLCH 往返、对比度求解工具函数准确", () => {
  assert.equal(mix("#000000", "#ffffff", 0.5), "#808080");
  assert.equal(mix("#123456", "#ffffff", 0), "#123456");
  assert.equal(Math.round(contrast("#000000", "#ffffff")), 21);
  assert.equal(contrast("#123456", "#123456"), 1);

  const sample = "#3d5afe";
  const o = oklch(sample);
  const round = fromOklch(o.l, o.c, o.h);
  assert.ok(parseHex(round));
  assert.ok(Math.abs(oklch(round).l - o.l) < 0.01);

  const lifted = ensureContrast("#222222", ["#181a21"], 4.5, "lighter");
  assert.ok(contrast(lifted, "#181a21") >= 4.5);

  // 任意底色经 pickInk 选出的深浅字都满足 ≥ 4.5:1
  for (const swatch of [
    "#000000",
    "#ffffff",
    "#808080",
    "#767676",
    "#3d5afe",
    "#ffee88",
    "#5fd6a0",
  ]) {
    assert.ok(
      contrast(pickInk(swatch), swatch) >= 4.5,
      `pickInk(${swatch}) 对比度不足`,
    );
  }
});

test("每个方案深浅两套的原始表面满足层次阶梯（L0→L1→L2→L3 每阶 ΔL：深色 ≥ 0.03、浅色 ≥ 0.015）", () => {
  const themes = allThemes();
  assert.equal(themes.length, (PALETTES.length + 1) * 2);
  for (const theme of themes) {
    const tool = mixOklch(theme.bg, theme.panel, 0.5);
    const l0 = oklch(theme.bg).l;
    const l1 = oklch(tool).l;
    const l2 = oklch(theme.panel).l;
    const l3 = oklch(theme.tile).l;
    assert.ok(
      l1 - l0 >= surfaceStepMin(theme.scheme),
      `${theme.id}/${theme.scheme} L1-L0 = ${(l1 - l0).toFixed(4)}`,
    );
    assert.ok(
      l2 - l1 >= surfaceStepMin(theme.scheme),
      `${theme.id}/${theme.scheme} L2-L1 = ${(l2 - l1).toFixed(4)}`,
    );
    assert.ok(
      l3 - l2 >= surfaceStepMin(theme.scheme),
      `${theme.id}/${theme.scheme} L3-L2 = ${(l3 - l2).toFixed(4)}`,
    );
  }
});

test("每个方案深浅两套的正文、次要文字与语义色对工作区各底色对比度均 ≥ 4.5", () => {
  const themes = allThemes();
  assert.equal(themes.length, (PALETTES.length + 1) * 2);
  for (const theme of themes) {
    const tool = mixOklch(theme.bg, theme.panel, 0.5);
    const grounds = [
      ["bg", theme.bg],
      ["tool", tool],
      ["panel", theme.panel],
      ["tile", theme.tile],
    ] as const;
    for (const ink of ["text", "muted"] as const) {
      for (const [name, ground] of grounds) {
        const ratio = contrast(theme[ink], ground);
        assert.ok(
          ratio >= THEME_RULES.textContrastMin,
          `${theme.id}/${theme.scheme} ${ink}/${name} = ${ratio.toFixed(2)}`,
        );
      }
    }
    for (const status of ["ok", "warn", "danger", "info"] as const) {
      for (const [name, ground] of [
        ["tool", tool],
        ["panel", theme.panel],
      ] as const) {
        const ratio = contrast(theme[status], ground);
        assert.ok(
          ratio >= THEME_RULES.statusContrastMin,
          `${theme.id}/${theme.scheme} ${status}/${name} = ${ratio.toFixed(2)}`,
        );
      }
    }
  }
});

test("自定义主题遇到极端底色输入时自动钳制，仍维持层次阶梯与文字对比度", () => {
  const extremes: Array<{ name: string; custom: CustomTheme }> = [
    {
      name: "全黑相同",
      custom: {
        accent: "#000000",
        radius: 12,
        dark: { bg: "#000000", panel: "#000000" },
        light: { bg: "#000000", panel: "#000000" },
      },
    },
    {
      name: "全白相同",
      custom: {
        accent: "#ffffff",
        radius: 12,
        dark: { bg: "#ffffff", panel: "#ffffff" },
        light: { bg: "#ffffff", panel: "#ffffff" },
      },
    },
    {
      name: "明暗倒挂",
      custom: {
        accent: "#121212",
        radius: 12,
        dark: { bg: "#555555", panel: "#111111" },
        light: { bg: "#fcfcfc", panel: "#cccccc" },
      },
    },
    {
      name: "荧光高饱和",
      custom: {
        accent: "#ffff00",
        radius: 12,
        dark: { bg: "#ff00ff", panel: "#00ff00" },
        light: { bg: "#00ffff", panel: "#ff0088" },
      },
    },
  ];

  for (const { name, custom } of extremes) {
    for (const scheme of SCHEMES) {
      const theme = customTheme(custom, scheme);
      const tool = mixOklch(theme.bg, theme.panel, 0.5);
      const steps = [
        oklch(tool).l - oklch(theme.bg).l,
        oklch(theme.panel).l - oklch(tool).l,
        oklch(theme.tile).l - oklch(theme.panel).l,
      ];
      for (const step of steps) {
        assert.ok(
          step >= THEME_RULES.surfaceStepMin,
          `${name}/${scheme} 层次步进不足: ${step.toFixed(4)}`,
        );
      }
      for (const ground of [theme.bg, tool, theme.panel, theme.tile]) {
        assert.ok(
          contrast(theme.text, ground) >= THEME_RULES.textContrastMin,
          `${name}/${scheme} text 对比度不足`,
        );
        assert.ok(
          contrast(theme.muted, ground) >= THEME_RULES.textContrastMin,
          `${name}/${scheme} muted 对比度不足`,
        );
      }
    }
  }
});
