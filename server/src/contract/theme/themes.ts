import { mix, parseHex } from "./color.ts";

/**
 * 客户端的主题。一个主题只是一小组颜色；界面上用到的其余颜色
 * （分隔线、按钮底、阴影等）都由 themeVars 从这几样推出来，
 * 所以加一个主题只要填这张表，自定义主题也走同一条路。
 */
export interface Theme {
  id: string;
  name: string;
  scheme: "dark" | "light";
  /** 窗口的底色 */
  bg: string;
  /** 面板的底色 */
  panel: string;
  /** 模块（面板里的小卡片）的底色 */
  tile: string;
  text: string;
  muted: string;
  /** 强调色：选中、进度、主要动作 */
  accent: string;
  ok: string;
  warn: string;
  /** 危险或拒绝：非法落点、警告操作 */
  danger: string;
  /** 面板的圆角 */
  radius: number;
  /** 窗口底色上要不要带一点强调色的光晕 */
  glow?: boolean;
}

/** 用户自己调的那几样；别的由它们推出来 */
export interface CustomTheme {
  scheme: "dark" | "light";
  bg: string;
  panel: string;
  accent: string;
  radius: number;
}

export const CUSTOM_ID = "custom";
export const RADIUS_RANGE = { min: 0, max: 22 };

/**
 * 内置主题。后四个的配色参照了大家熟悉的工具的深色界面，
 * 名字里写明是「风格」——只取配色，不是它们的官方主题。
 */
export const THEMES: Theme[] = [
  {
    id: "midnight",
    name: "午夜",
    scheme: "dark",
    bg: "#0b0c10",
    panel: "#121318",
    tile: "#181a21",
    text: "#f1f2f5",
    muted: "#8e929e",
    accent: "#8f97ff",
    ok: "#4fd08b",
    warn: "#f5b94e",
    danger: "#f87171",
    radius: 16,
    glow: true,
  },
  {
    id: "paper",
    name: "纸白",
    scheme: "light",
    bg: "#e9e7e1",
    panel: "#f6f5f1",
    tile: "#ffffff",
    text: "#1a1a1c",
    muted: "#636267",
    accent: "#3d5afe",
    ok: "#1fa965",
    warn: "#d98a0b",
    danger: "#dc2626",
    radius: 16,
  },
  {
    id: "mist",
    name: "晨雾",
    scheme: "light",
    bg: "#e3e8f0",
    panel: "#f3f6fa",
    tile: "#ffffff",
    text: "#131826",
    muted: "#576074",
    accent: "#4f46e5",
    ok: "#16a34a",
    warn: "#d97706",
    danger: "#dc2626",
    radius: 16,
    glow: true,
  },
  {
    id: "vscode",
    name: "VS Code 风格",
    scheme: "dark",
    bg: "#181818",
    panel: "#1f1f1f",
    tile: "#2a2a2b",
    text: "#cccccc",
    muted: "#a0a0a0",
    accent: "#3794ff",
    ok: "#89d185",
    warn: "#cca700",
    danger: "#f14c4c",
    radius: 6,
  },
  {
    id: "goland",
    name: "GoLand 风格",
    scheme: "dark",
    bg: "#1e1f22",
    panel: "#2b2d30",
    tile: "#35373b",
    text: "#dfe1e5",
    muted: "#9da0a8",
    accent: "#3574f0",
    ok: "#5fad65",
    warn: "#f2c55c",
    danger: "#f75464",
    radius: 8,
  },
  {
    id: "discord",
    name: "Discord 风格",
    scheme: "dark",
    bg: "#1e1f22",
    panel: "#313338",
    tile: "#2b2d31",
    text: "#f2f3f5",
    muted: "#b5bac1",
    accent: "#5865f2",
    ok: "#23a55a",
    warn: "#f0b232",
    danger: "#f23f42",
    radius: 12,
  },
  {
    id: "nord",
    name: "极光",
    scheme: "dark",
    bg: "#2e3440",
    panel: "#3b4252",
    tile: "#434c5e",
    text: "#eceff4",
    muted: "#b9c1cf",
    accent: "#88c0d0",
    ok: "#a3be8c",
    warn: "#ebcb8b",
    danger: "#bf616a",
    radius: 14,
  },
  {
    id: "forest",
    name: "松林",
    scheme: "dark",
    bg: "#0e1512",
    panel: "#141d18",
    tile: "#1b2620",
    text: "#e6efe9",
    muted: "#879a8e",
    accent: "#5fd6a0",
    ok: "#7bd88f",
    warn: "#e6c15a",
    danger: "#e87070",
    radius: 18,
    glow: true,
  },
];

export const DEFAULT_CUSTOM: CustomTheme = {
  scheme: "dark",
  bg: "#101014",
  panel: "#17181d",
  accent: "#ff8a5c",
  radius: 14,
};

/**
 * 自定义主题换深浅时，窗口底和面板底跟着换成这一套，免得浅色的字压在深色的底上。
 * 浅色这一套就是对比度测试里用的那一套。
 */
export const CUSTOM_BASES: Record<
  CustomTheme["scheme"],
  Pick<CustomTheme, "bg" | "panel">
> = {
  dark: { bg: DEFAULT_CUSTOM.bg, panel: DEFAULT_CUSTOM.panel },
  light: { bg: "#e9e8e3", panel: "#f6f5f2" },
};

export function isThemeId(value: unknown): value is string {
  return value === CUSTOM_ID || THEMES.some((theme) => theme.id === value);
}

/** 把一份来路不明的自定义主题合进来，每一项都检查过才收 */
export function patchCustom(current: CustomTheme, patch: unknown): CustomTheme {
  if (typeof patch !== "object" || patch === null) return current;
  const p = patch as Record<string, unknown>;
  const next = { ...current };
  if (p.scheme === "dark" || p.scheme === "light") next.scheme = p.scheme;
  for (const key of ["bg", "panel", "accent"] as const) {
    const value = p[key];
    if (typeof value === "string" && parseHex(value)) {
      next[key] = value.toLowerCase();
    }
  }
  if (typeof p.radius === "number" && Number.isFinite(p.radius)) {
    next.radius = Math.min(
      RADIUS_RANGE.max,
      Math.max(RADIUS_RANGE.min, Math.round(p.radius)),
    );
  }
  return next;
}

/** 由用户调的那几样推出一个完整的主题 */
export function customTheme(custom: CustomTheme): Theme {
  const dark = custom.scheme === "dark";
  return {
    id: CUSTOM_ID,
    name: "自定义",
    scheme: custom.scheme,
    bg: custom.bg,
    panel: custom.panel,
    // 模块比面板亮一档；浅色主题里直接用白
    tile: dark ? mix(custom.panel, "#ffffff", 0.06) : "#ffffff",
    text: dark ? "#f1f2f4" : "#1b1b1d",
    muted: dark ? "#9a9da6" : "#66666c",
    accent: custom.accent,
    ok: dark ? "#4fd08b" : "#1fa965",
    warn: dark ? "#f5b94e" : "#e39a13",
    danger: dark ? "#f87171" : "#dc2626",
    radius: custom.radius,
  };
}

export function resolveTheme(id: string, custom: CustomTheme): Theme {
  if (id === CUSTOM_ID) return customTheme(custom);
  return THEMES.find((theme) => theme.id === id) ?? (THEMES[0] as Theme);
}
