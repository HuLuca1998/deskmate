import { mix, parseHex } from "./color.ts";

/**
 * 主题 = 主题方案 × 明暗（用户 2026-12-01 给的参考图：「明暗」浅色 / 深色 / 跟随系统，「主题方案」单独选）。
 * 一个方案带一深一浅两套颜色；界面上用到的其余颜色（分隔线、按钮底、阴影……）都由
 * client 的 themeVars 从这几样推出来，所以加一个方案只要填这张表，自定义也走同一条路。
 * 方案的名字是界面文案，不在这里：client 的词条里按 id 取（theme.palette.<id>）。
 */

export type Scheme = "dark" | "light";

/** 一套颜色 */
export interface Colors {
  /** 窗口的底色：面板之间的缝、菜单 */
  bg: string;
  /** 面板的底色 */
  panel: string;
  /** 组件（面板里的小卡片）的底色 */
  tile: string;
  text: string;
  muted: string;
  /** 强调色：选中、进度、主要动作 */
  accent: string;
  ok: string;
  warn: string;
  /** 危险或拒绝 */
  danger: string;
}

export interface Palette {
  id: string;
  light: Colors;
  dark: Colors;
  /** 面板的圆角，所有圆角都从它推 */
  radius: number;
  /** 窗口底上要不要带一点强调色的光晕 */
  glow?: boolean;
}

/** 推变量用的：某个方案在某种明暗下的一整套 */
export interface Theme extends Colors {
  id: string;
  scheme: Scheme;
  radius: number;
  glow: boolean;
}

/** 自定义：强调色、圆角，以及深浅两套窗口底和面板底；别的推出来 */
export interface CustomTheme {
  accent: string;
  radius: number;
  dark: { bg: string; panel: string };
  light: { bg: string; panel: string };
}

export const CUSTOM_ID = "custom";
export const RADIUS_RANGE = { min: 0, max: 22 };

const STATUS = {
  dark: { ok: "#4fd08b", warn: "#f5b94e", danger: "#f87171" },
  light: { ok: "#1a8f55", warn: "#b86e00", danger: "#d92d2d" },
};

/**
 * 内置方案。带「风格」的几个只取了相近的配色，不是那些产品的官方主题（docs/rules/07-color.md §3）。
 * 深色的那几套沿用测试客户端里用户看过的；浅色的照各自产品的浅色版配。
 */
export const PALETTES: Palette[] = [
  {
    id: "graphite",
    radius: 16,
    glow: true,
    dark: {
      bg: "#0b0c10",
      panel: "#121318",
      tile: "#181a21",
      text: "#f1f2f5",
      muted: "#8e929e",
      accent: "#8f97ff",
      ...STATUS.dark,
    },
    light: {
      bg: "#e9e7e1",
      panel: "#f6f5f1",
      tile: "#ffffff",
      text: "#1a1a1c",
      muted: "#636267",
      accent: "#3d5afe",
      ...STATUS.light,
    },
  },
  {
    id: "mist",
    radius: 16,
    glow: true,
    dark: {
      bg: "#0d1020",
      panel: "#13172a",
      tile: "#1a1f36",
      text: "#eef0fa",
      muted: "#9aa1bd",
      accent: "#8b86ff",
      ...STATUS.dark,
    },
    light: {
      bg: "#e3e8f0",
      panel: "#f3f6fa",
      tile: "#ffffff",
      text: "#131826",
      muted: "#576074",
      accent: "#4f46e5",
      ...STATUS.light,
    },
  },
  {
    id: "forest",
    radius: 18,
    glow: true,
    dark: {
      bg: "#0e1512",
      panel: "#141d18",
      tile: "#1b2620",
      text: "#e6efe9",
      muted: "#879a8e",
      accent: "#5fd6a0",
      ...STATUS.dark,
    },
    light: {
      bg: "#e4ebe7",
      panel: "#f3f7f4",
      tile: "#ffffff",
      text: "#14201a",
      muted: "#56685d",
      accent: "#18794e",
      ...STATUS.light,
    },
  },
  {
    id: "aurora",
    radius: 14,
    dark: {
      bg: "#2e3440",
      panel: "#3b4252",
      tile: "#434c5e",
      text: "#eceff4",
      muted: "#b9c1cf",
      accent: "#88c0d0",
      ok: "#a3be8c",
      warn: "#ebcb8b",
      danger: "#bf616a",
    },
    light: {
      bg: "#d8dee9",
      panel: "#eceff4",
      tile: "#ffffff",
      text: "#2e3440",
      muted: "#4c566a",
      accent: "#5e81ac",
      ...STATUS.light,
    },
  },
  {
    id: "vscode",
    radius: 6,
    dark: {
      bg: "#181818",
      panel: "#1f1f1f",
      tile: "#2a2a2b",
      text: "#cccccc",
      muted: "#a0a0a0",
      accent: "#3794ff",
      ok: "#89d185",
      warn: "#cca700",
      danger: "#f14c4c",
    },
    light: {
      bg: "#e8e8e8",
      panel: "#f8f8f8",
      tile: "#ffffff",
      text: "#1f1f1f",
      muted: "#616161",
      accent: "#005fb8",
      ...STATUS.light,
    },
  },
  {
    id: "goland",
    radius: 8,
    dark: {
      bg: "#1e1f22",
      panel: "#2b2d30",
      tile: "#35373b",
      text: "#dfe1e5",
      muted: "#9da0a8",
      accent: "#3574f0",
      ok: "#5fad65",
      warn: "#f2c55c",
      danger: "#f75464",
    },
    light: {
      bg: "#ebecf0",
      panel: "#f7f8fa",
      tile: "#ffffff",
      text: "#1e1f22",
      muted: "#5a5d63",
      accent: "#3574f0",
      ...STATUS.light,
    },
  },
  {
    id: "discord",
    radius: 12,
    dark: {
      bg: "#1e1f22",
      panel: "#313338",
      tile: "#2b2d31",
      text: "#f2f3f5",
      muted: "#b5bac1",
      accent: "#5865f2",
      ok: "#23a55a",
      warn: "#f0b232",
      danger: "#f23f42",
    },
    light: {
      bg: "#e3e5e8",
      panel: "#f2f3f5",
      tile: "#ffffff",
      text: "#060607",
      muted: "#4e5058",
      accent: "#5865f2",
      ...STATUS.light,
    },
  },
];

export const DEFAULT_CUSTOM: CustomTheme = {
  accent: "#ff8a5c",
  radius: 14,
  dark: { bg: "#101014", panel: "#17181d" },
  light: { bg: "#e9e8e3", panel: "#f6f5f2" },
};

export function isPaletteId(value: unknown): value is string {
  return value === CUSTOM_ID || PALETTES.some((p) => p.id === value);
}

function hex(value: unknown): string | undefined {
  return typeof value === "string" && parseHex(value)
    ? value.toLowerCase()
    : undefined;
}

function patchBases(
  current: CustomTheme["dark"],
  patch: unknown,
): CustomTheme["dark"] {
  if (typeof patch !== "object" || patch === null) return current;
  const p = patch as Record<string, unknown>;
  return { bg: hex(p.bg) ?? current.bg, panel: hex(p.panel) ?? current.panel };
}

/** 把一份来路不明的自定义主题合进来，每一项都检查过才收 */
export function patchCustom(current: CustomTheme, patch: unknown): CustomTheme {
  if (typeof patch !== "object" || patch === null) return current;
  const p = patch as Record<string, unknown>;
  const next: CustomTheme = {
    accent: hex(p.accent) ?? current.accent,
    radius: current.radius,
    dark: patchBases(current.dark, p.dark),
    light: patchBases(current.light, p.light),
  };
  if (typeof p.radius === "number" && Number.isFinite(p.radius)) {
    next.radius = Math.min(
      RADIUS_RANGE.max,
      Math.max(RADIUS_RANGE.min, Math.round(p.radius)),
    );
  }
  return next;
}

/** 由用户调的那几样推出某种明暗下的整套颜色 */
export function customTheme(custom: CustomTheme, scheme: Scheme): Theme {
  const dark = scheme === "dark";
  const base = custom[scheme];
  return {
    id: CUSTOM_ID,
    scheme,
    radius: custom.radius,
    glow: false,
    bg: base.bg,
    panel: base.panel,
    // 组件比面板亮一档；浅色里直接用白
    tile: dark ? mix(base.panel, "#ffffff", 0.06) : "#ffffff",
    text: dark ? "#f1f2f4" : "#1b1b1d",
    muted: dark ? "#9a9da6" : "#66666c",
    accent: custom.accent,
    ...STATUS[scheme],
  };
}

/** 方案 + 明暗 → 整套颜色。认不出的方案退回第一个 */
export function resolveTheme(
  paletteId: string,
  scheme: Scheme,
  custom: CustomTheme,
): Theme {
  if (paletteId === CUSTOM_ID) return customTheme(custom, scheme);
  const palette =
    PALETTES.find((p) => p.id === paletteId) ?? (PALETTES[0] as Palette);
  return {
    id: palette.id,
    scheme,
    radius: palette.radius,
    glow: palette.glow === true,
    ...palette[scheme],
  };
}
