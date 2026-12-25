import assert from "node:assert/strict";
import { test } from "node:test";
import { contrast, mix, oklch, parseHex } from "../../../server/src/contract/theme/color.ts";
import {
  CUSTOM_ID,
  type CustomTheme,
  customTheme,
  DEFAULT_CUSTOM,
  PALETTES,
  resolveTheme,
  type Scheme,
  surfaceStepMin,
  THEME_RULES,
  type Theme,
} from "../../../server/src/contract/theme/themes.ts";
import { themeVars } from "./theme-vars.ts";

const SCHEMES: Scheme[] = ["dark", "light"];

const allThemes = (): Theme[] => [
  ...PALETTES.flatMap((p) => SCHEMES.map((s) => resolveTheme(p.id, s, DEFAULT_CUSTOM))),
  ...SCHEMES.map((s) => customTheme(DEFAULT_CUSTOM, s)),
];

/** 供测试断言某套推出来的变量满足全部层次、分界线、四档文字、强调色与语义色规范 */
/**
 * fillMin：压在半透明淡底上的字至少多少。内置方案和默认自定义要到文字的线；
 * 极端的自定义输入（比如深色方案里底色和强调色全设成白的）有些组合本来就凑不出来，只要求读得出
 */
function assertThemeInvariants(label: string, theme: Theme, fillMin?: number): void {
  const v = themeVars(theme);
  const dark = theme.scheme === "dark";
  const hex = (name: string) => {
    const val = v[name] ?? "";
    assert.ok(parseHex(val), `${label} ${name} 必须是合法 #rrggbb，实际是 ${val}`);
    return val;
  };

  // 1. 五层表面阶梯
  const l0 = hex("--window");
  const l1 = hex("--surface-tool");
  const l2 = hex("--background");
  const l3 = hex("--card");
  const l4 = hex("--popover");
  assert.equal(v["--sidebar"], l0, `${label} --sidebar 与 --window 同层`);

  const ls = [l0, l1, l2, l3, l4].map((c) => oklch(c).l);
  const steps = dark
    ? [
        ["L1-L0", (ls[1] ?? 0) - (ls[0] ?? 0)],
        ["L2-L1", (ls[2] ?? 0) - (ls[1] ?? 0)],
        ["L3-L2", (ls[3] ?? 0) - (ls[2] ?? 0)],
        ["L4-L3", (ls[4] ?? 0) - (ls[3] ?? 0)],
      ]
    : [
        ["L1-L0", (ls[1] ?? 0) - (ls[0] ?? 0)],
        ["L2-L1", (ls[2] ?? 0) - (ls[1] ?? 0)],
        ["L3-L2", (ls[3] ?? 0) - (ls[2] ?? 0)],
      ];
  for (const [name, delta] of steps as Array<[string, number]>) {
    assert.ok(
      delta >= surfaceStepMin(theme.scheme),
      `${label} ${name} = ${delta.toFixed(4)} < ${surfaceStepMin(theme.scheme)}`,
    );
  }
  if (!dark) {
    assert.equal(l4, "#ffffff", `${label} 浅色浮层保持纯白`);
  }

  // 2. 两级分界线
  const borderStrong = hex("--border-strong");
  const borderSoft = hex("--border");
  const inputBorder = hex("--input");
  assert.equal(v["--sidebar-border"], borderStrong, `${label} 菜单分界用结构线`);

  for (const [name, ground] of [
    ["window", l0],
    ["surface-tool", l1],
    ["background", l2],
  ] as const) {
    const ratio = contrast(borderStrong, ground);
    assert.ok(
      ratio >= THEME_RULES.borderStrongMin,
      `${label} --border-strong/${name} = ${ratio.toFixed(2)} < ${THEME_RULES.borderStrongMin}`,
    );
  }
  for (const [name, ground] of [
    ["background", l2],
    ["card", l3],
  ] as const) {
    const ratio = contrast(borderSoft, ground);
    assert.ok(
      ratio >= THEME_RULES.borderSoftMin,
      `${label} --border/${name} = ${ratio.toFixed(2)} < ${THEME_RULES.borderSoftMin}`,
    );
    assert.ok(
      contrast(inputBorder, ground) >= 1.45,
      `${label} --input/${name} = ${contrast(inputBorder, ground).toFixed(2)}`,
    );
  }
  assert.ok(contrast(borderStrong, l2) > contrast(borderSoft, l2), `${label} 结构线必须比装饰线更清楚`);

  // 3. 四档文字对全部 5 层底色的对比度与单调排序
  const text = hex("--foreground");
  const muted = hex("--muted-foreground");
  const placeholder = hex("--text-placeholder");
  const disabled = hex("--text-disabled");
  const surfaces = [
    ["window", l0],
    ["surface-tool", l1],
    ["background", l2],
    ["card", l3],
    ["popover", l4],
  ] as const;

  for (const [name, ground] of surfaces) {
    const cText = contrast(text, ground);
    const cMuted = contrast(muted, ground);
    const cPh = contrast(placeholder, ground);
    const cDis = contrast(disabled, ground);
    assert.ok(cText >= THEME_RULES.textContrastMin, `${label} foreground/${name} = ${cText.toFixed(2)}`);
    assert.ok(cMuted >= THEME_RULES.textContrastMin, `${label} muted/${name} = ${cMuted.toFixed(2)}`);
    assert.ok(cPh >= THEME_RULES.placeholderContrastMin, `${label} placeholder/${name} = ${cPh.toFixed(2)}`);
    assert.ok(cDis >= THEME_RULES.disabledContrastMin, `${label} disabled/${name} = ${cDis.toFixed(2)}`);
    assert.ok(
      cText > cMuted && cMuted > cPh && cPh > cDis,
      `${label} ${name} 四档文字对比度必须严格递减: ${cText.toFixed(2)} > ${cMuted.toFixed(2)} > ${cPh.toFixed(2)} > ${cDis.toFixed(2)}`,
    );
  }

  // 4. 强调色与按钮字、链接字
  const primary = hex("--primary");
  const primaryFg = hex("--primary-foreground");
  const primaryText = hex("--primary-text");
  assert.ok(
    contrast(primary, l2) >= THEME_RULES.primaryContrastMin,
    `${label} --primary/--background = ${contrast(primary, l2).toFixed(2)}`,
  );
  assert.ok(
    contrast(primaryFg, primary) >= THEME_RULES.textContrastMin,
    `${label} --primary-foreground/--primary = ${contrast(primaryFg, primary).toFixed(2)}`,
  );
  for (const [name, ground] of [
    ["surface-tool", l1],
    ["background", l2],
    ["card", l3],
  ] as const) {
    assert.ok(
      contrast(primaryText, ground) >= THEME_RULES.textContrastMin,
      `${label} --primary-text/${name} = ${contrast(primaryText, ground).toFixed(2)}`,
    );
  }

  // 5. 语义状态色与改动增删色
  for (const token of [
    "--ok",
    "--warn",
    "--destructive",
    "--danger",
    "--info",
    "--diff-add",
    "--diff-del",
    "--diff-mod",
    "--diff-rename",
  ]) {
    const color = hex(token);
    for (const [name, ground] of [
      ["surface-tool", l1],
      ["background", l2],
    ] as const) {
      const ratio = contrast(color, ground);
      assert.ok(ratio >= THEME_RULES.statusContrastMin, `${label} ${token}/${name} = ${ratio.toFixed(2)}`);
    }
  }

  // 压在半透明淡底上的字（07-color §4）：界面上很多字不是直接压在五层纯色底上，而是压在这些淡底上。
  // 淡底叠在哪一层都要够：开着的开关、选中的选项（primary-soft / hover）、悬停的那一行（accent）、状态徽标和 diff 行
  const fill = (name: string): [string, number] => {
    const m = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/.exec(v[name] ?? "");
    assert.ok(m, `${label} ${name} 应该是 rgb(r g b / a)，实际是 ${v[name]}`);
    const h = (n: string | undefined) => Number(n).toString(16).padStart(2, "0");
    return [`#${h(m[1])}${h(m[2])}${h(m[3])}`, Number(m[4])];
  };
  for (const [text, on, min] of [
    ["--primary-text", "--primary-soft", THEME_RULES.textContrastMin],
    ["--primary-text", "--primary-hover", THEME_RULES.textContrastMin],
    ["--muted-foreground", "--accent", THEME_RULES.textContrastMin],
    ["--ok", "--ok-soft", THEME_RULES.statusContrastMin],
    ["--warn", "--warn-soft", THEME_RULES.statusContrastMin],
    ["--danger", "--danger-soft", THEME_RULES.statusContrastMin],
    ["--info", "--info-soft", THEME_RULES.statusContrastMin],
    ["--diff-add", "--diff-add-bg", THEME_RULES.statusContrastMin],
    ["--diff-del", "--diff-del-bg", THEME_RULES.statusContrastMin],
  ] as const) {
    const [color, alpha] = fill(on);
    for (const [i, ground] of [l0, l1, l2, l3, l4].entries()) {
      const ratio = contrast(hex(text), mix(ground, color, alpha));
      // 留一点余量：变量里的透明度只留三位小数、颜色取整到 8 位，和推的时候差一丁点
      const need = fillMin ?? min - 0.03;
      assert.ok(ratio >= need, `${label} ${text} 压在 ${on}@L${i} 上 = ${ratio.toFixed(2)} < ${need}`);
    }
  }
  for (const [i, ground] of [l0, l1, l2, l3, l4].entries()) {
    const ratio = contrast(hex("--primary-text"), ground);
    assert.ok(ratio >= THEME_RULES.textContrastMin, `${label} --primary-text@L${i} = ${ratio.toFixed(2)}`);
  }
}

test("每个方案、每种明暗推出来的变量表一致，保留全部旧变量并补齐插件可用的新变量", () => {
  assert.ok(PALETTES.length >= 5, "主题表不得为空");
  const themes = allThemes();
  assert.equal(themes.length, (PALETTES.length + 1) * 2);
  const first = themeVars(themes[0] as Theme);
  const keys = Object.keys(first);

  const required = [
    // 旧变量（向后兼容已安装插件）
    "--background",
    "--foreground",
    "--card",
    "--card-foreground",
    "--popover",
    "--popover-foreground",
    "--primary",
    "--primary-foreground",
    "--secondary",
    "--muted",
    "--muted-foreground",
    "--accent",
    "--destructive",
    "--border",
    "--input",
    "--ring",
    "--radius",
    "--sidebar",
    "--sidebar-border",
    "--window",
    "--ok",
    "--warn",
    // 本次新增变量
    "--surface-tool",
    "--border-strong",
    "--text-placeholder",
    "--text-disabled",
    "--primary-text",
    "--primary-soft",
    "--primary-hover",
    "--primary-border",
    "--sash-hover",
    "--drag-overlay",
    "--ok-soft",
    "--ok-border",
    "--warn-soft",
    "--warn-border",
    "--destructive-soft",
    "--destructive-border",
    "--danger",
    "--danger-soft",
    "--danger-border",
    "--info",
    "--info-soft",
    "--info-border",
    "--diff-add",
    "--diff-add-bg",
    "--diff-add-strong",
    "--diff-del",
    "--diff-del-bg",
    "--diff-del-strong",
    "--diff-mod",
    "--diff-mod-bg",
    "--diff-rename",
    "--diff-hunk-bg",
  ];

  for (const name of required) {
    assert.ok(keys.includes(name), `缺少变量 ${name}`);
    // 插件 sdk-runtime.ts readTheme 过滤规则：名称 ≤ 40 字符，值 < 200 字符
    assert.match(name, /^--[a-z0-9-]{1,40}$/, `插件 SDK 不认的变量名 ${name}`);
    assert.ok((first[name] ?? "").length < 200, `变量 ${name} 超过插件 SDK 200 字符上限`);
  }
  for (const theme of themes) {
    assert.deepEqual(Object.keys(themeVars(theme)), keys);
  }
});

test("全部内置方案与默认自定义（深浅两套）均满足五层阶梯、两级线、四档字、强调与语义色守护", () => {
  assert.ok(PALETTES.length >= 5, "主题表不得为空");
  const themes = allThemes();
  for (const theme of themes) {
    assertThemeInvariants(`${theme.id}/${theme.scheme}`, theme);
  }
});

test("极端自定义主题输入下，推导出的全套变量仍满足全部对比度与层次底线", () => {
  const extremeInputs: Array<{ name: string; custom: CustomTheme }> = [
    {
      name: "底色与强调色全黑",
      custom: {
        accent: "#000000",
        radius: 10,
        dark: { bg: "#000000", panel: "#000000" },
        light: { bg: "#000000", panel: "#000000" },
      },
    },
    {
      name: "底色与强调色全白",
      custom: {
        accent: "#ffffff",
        radius: 10,
        dark: { bg: "#ffffff", panel: "#ffffff" },
        light: { bg: "#ffffff", panel: "#ffffff" },
      },
    },
    {
      name: "底色强调色全中灰",
      custom: {
        accent: "#808080",
        radius: 10,
        dark: { bg: "#808080", panel: "#808080" },
        light: { bg: "#808080", panel: "#808080" },
      },
    },
    {
      name: "底色倒挂且强调色隐身",
      custom: {
        accent: "#191b22",
        radius: 10,
        dark: { bg: "#444855", panel: "#191b22" },
        light: { bg: "#f8f8f8", panel: "#d0d0d0" },
      },
    },
    {
      name: "高饱和荧光撞色",
      custom: {
        accent: "#ffff00",
        radius: 10,
        dark: { bg: "#ff00ff", panel: "#00ff00" },
        light: { bg: "#00ffff", panel: "#ff00aa" },
      },
    },
  ];
  for (const { name, custom } of extremeInputs) {
    for (const scheme of SCHEMES) {
      const theme = resolveTheme(CUSTOM_ID, scheme, custom);
      // 极端输入：五层纯色底上的规矩照旧全要过；压在淡底上的只要求读得出（3.0）
      assertThemeInvariants(`extreme:${name}/${scheme}`, theme, 3);
    }
  }
});

test("强调色亮的时候压在上面的字用深色，暗的时候用白色，且对比度 ≥ 4.5", () => {
  const light = themeVars(resolveTheme(CUSTOM_ID, "dark", { ...DEFAULT_CUSTOM, accent: "#ffee88" }));
  const dark = themeVars(resolveTheme(CUSTOM_ID, "dark", { ...DEFAULT_CUSTOM, accent: "#2233aa" }));
  assert.equal(light["--primary-foreground"], "#05060a");
  assert.equal(dark["--primary-foreground"], "#ffffff");
  assert.ok(contrast(light["--primary-foreground"] ?? "", light["--primary"] ?? "") >= 4.5);
  assert.ok(contrast(dark["--primary-foreground"] ?? "", dark["--primary"] ?? "") >= 4.5);
});

test("圆角按方案的 radius 推，夹在范围里；菜单用平的窗口底色", () => {
  // 内置方案现在都是 shadcn 的同一档圆角：用自定义的两头比
  const sharp = themeVars(resolveTheme(CUSTOM_ID, "dark", { ...DEFAULT_CUSTOM, radius: 4 }));
  const soft = themeVars(resolveTheme(CUSTOM_ID, "dark", { ...DEFAULT_CUSTOM, radius: 22 }));
  const px = (v: string | undefined) => Number.parseInt(v ?? "0", 10);
  assert.ok(px(sharp["--radius"]) < px(soft["--radius"]));
  assert.ok(px(sharp["--tile-radius"]) < px(soft["--tile-radius"]));
  assert.ok(px(sharp["--radius"]) >= 6 && px(soft["--radius"]) <= 14);
  assert.ok(parseHex(soft["--sidebar"] ?? ""), "菜单底色是一个纯色，不是渐变");
});

test("浅色遮罩与阴影跟随主题色相：暖灰主题不透出冷蓝灰", () => {
  const warmScrim = themeVars(resolveTheme("stone", "light", DEFAULT_CUSTOM))["--scrim"] ?? "";
  const m = /rgb\((\d+)\s+(\d+)\s+(\d+)/.exec(warmScrim);
  assert.ok(m, `期望 rgb(...)，实际为 ${warmScrim}`);
  assert.ok(Number(m[1]) >= Number(m[3]), `暖灰主题浅色遮罩不应偏蓝：${warmScrim}`);
});
