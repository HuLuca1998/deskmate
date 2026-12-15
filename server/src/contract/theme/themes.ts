import {
  deriveByContrast,
  ensureContrast,
  fromOklch,
  oklch,
  parseHex,
} from "./color.ts";

/**
 * 主题 = 主题方案 × 明暗（用户 2026-12-01 给的参考图：「明暗」浅色 / 深色 / 跟随系统，「主题方案」单独选）。
 * 一个方案带一深一浅两套原始色；界面上用到的其余变量（工具视图底、浮层底、结构线/装饰线、
 * 四档文字、强调色四态、语义与改动增删色……）都由 client 的 themeVars 从这几样推出来。
 * 方案的名字是界面文案，不在这里：client 的词条里按 id 取（theme.palette.<id>）。
 */

export type Scheme = "dark" | "light";

/** 色彩系统的量化底线（与 docs/rules/07-color.md 一致，守护测试与无头巡检共用） */
export const THEME_RULES = {
  /** 相邻表面层级最小 OKLCH 感知亮度差（ΔL） */
  surfaceStepMin: 0.03,
  /** 正文与次要文字对所有层底色的最低对比度（硬规矩 6，WCAG AA） */
  textContrastMin: 4.5,
  /** 占位文字对所有层底色的最低对比度（清晰可辨且弱于次要文字） */
  placeholderContrastMin: 3.0,
  /** 禁用文字对所有层底色的最低对比度（表明不可用但不消失） */
  disabledContrastMin: 2.2,
  /** 结构分界线（块与块之间）对两侧底色的最低对比度 */
  borderStrongMin: 1.65,
  /** 装饰分隔线（卡片边、行间线）对承载底色的最低对比度 */
  borderSoftMin: 1.28,
  /** 语义状态文字与改动增删标记对工作区底色的最低对比度 */
  statusContrastMin: 4.5,
  /** 实心强调色与焦点环对面板底色的最低非文本对比度（WCAG 1.4.11） */
  primaryContrastMin: 3.0,
} as const;

/** 一套原始颜色 */
export interface Colors {
  /** L0 窗口与侧栏菜单底色 */
  bg: string;
  /** L2 主面板（对话、首页、顶栏）底色 */
  panel: string;
  /** L3 卡片与组件底色 */
  tile: string;
  /** T1 正文文字 */
  text: string;
  /** T2 次要文字 */
  muted: string;
  /** 强调色：主要动作、选中、焦点、进度 */
  accent: string;
  /** 语义色：成功 / 新增 */
  ok: string;
  /** 语义色：警告 / 修改 */
  warn: string;
  /** 语义色：危险 / 删除 */
  danger: string;
  /** 语义色：信息 / 重命名 / 提示 */
  info: string;
}

export interface Palette {
  id: string;
  light: Colors;
  dark: Colors;
  /** 面板的圆角，所有圆角都从它推 */
  radius: number;
  /** 窗口底和主面板上要不要带一点极柔和的强调色光晕 */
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

/** 默认语义状态色：深浅两套在主面板与工具视图底上都达到 WCAG AA（≥ 4.5:1） */
const STATUS = {
  dark: {
    ok: "#4fd08b",
    warn: "#f5b94e",
    danger: "#f87171",
    info: "#60a5fa",
  },
  light: {
    ok: "#0f713f",
    warn: "#8a4b00",
    danger: "#bd2323",
    info: "#1a56c4",
  },
};

import { PALETTES } from "./palettes.ts";

export { PALETTES };

export const DEFAULT_CUSTOM: CustomTheme = {
  accent: "#ff8a5c",
  radius: 14,
  dark: { bg: "#0f1015", panel: "#1b1d24" },
  light: { bg: "#dfded8", panel: "#f5f4f0" },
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

/**
 * 自定义主题的底色钳制：用户可能填出极端组合（bg 与 panel 相同/倒挂、深色模式填纯白、
 * 浅色模式填纯黑、高饱和荧光底）。在不破坏合理输入的前提下，保住用户选的色相，
 * 将表面色度与 OKLCH 亮度钳制到能撑起 5 层阶梯和文字可读性的区间。
 */
function normalizeCustomSurfaces(
  rawBg: string,
  rawPanel: string,
  scheme: Scheme,
): { bg: string; panel: string; tile: string } {
  const dark = scheme === "dark";
  // 合理输入（亮度与阶差均已达标且色度不过曝）原样保留，不篡改用户微调出的精准色值
  const bgO = oklch(rawBg);
  const panelO = oklch(rawPanel);
  const maxSurfaceChroma = dark ? 0.055 : 0.035;
  const minGap = THEME_RULES.surfaceStepMin * 2 + 0.004; // 0.064，保证中间工具层距两端各 ≥ 0.030

  if (dark) {
    const bgOk = bgO.l >= 0.12 && bgO.l <= 0.3 && bgO.c <= maxSurfaceChroma;
    const bg = bgOk
      ? rawBg
      : fromOklch(
          Math.max(0.12, Math.min(0.3, bgO.l)),
          Math.min(bgO.c, maxSurfaceChroma),
          bgO.h,
        );
    const bgL = oklch(bg).l;
    const minPanelL = bgL + minGap;
    const maxPanelL = 0.39;
    const panelOk =
      panelO.l >= minPanelL &&
      panelO.l <= maxPanelL &&
      panelO.c <= maxSurfaceChroma;
    const panel = panelOk
      ? rawPanel
      : fromOklch(
          Math.max(minPanelL, Math.min(maxPanelL, panelO.l)),
          Math.min(panelO.c, maxSurfaceChroma),
          panelO.h,
        );
    const pO = oklch(panel);
    const tile = fromOklch(Math.min(pO.l + 0.044, 0.45), pO.c, pO.h);
    return { bg, panel, tile };
  }

  const bgOk = bgO.l >= 0.84 && bgO.l <= 0.905 && bgO.c <= maxSurfaceChroma;
  const bg = bgOk
    ? rawBg
    : fromOklch(
        Math.max(0.84, Math.min(0.905, bgO.l)),
        Math.min(bgO.c, maxSurfaceChroma),
        bgO.h,
      );
  const bgL = oklch(bg).l;
  const minPanelL = bgL + minGap;
  // 留出 ≥ 0.032 到纯白卡片（L=1.0），避免卡片与面板糊在一起
  const maxPanelL = 0.968;
  const panelOk =
    panelO.l >= minPanelL &&
    panelO.l <= maxPanelL &&
    panelO.c <= maxSurfaceChroma;
  const panel = panelOk
    ? rawPanel
    : fromOklch(
        Math.max(minPanelL, Math.min(maxPanelL, panelO.l)),
        Math.min(panelO.c, maxSurfaceChroma),
        panelO.h,
      );
  return { bg, panel, tile: "#ffffff" };
}

/** 由用户调的那几样推出某种明暗下的整套颜色（对任意极端输入做稳健钳制） */
export function customTheme(custom: CustomTheme, scheme: Scheme): Theme {
  const dark = scheme === "dark";
  const base = custom[scheme];
  const { bg, panel, tile } = normalizeCustomSurfaces(
    base.bg,
    base.panel,
    scheme,
  );
  // 预估最严苛底色（深色是浮层 L4，浅色是窗口底 L0），保证正文与次要文字在全层级都达标
  const tileO = oklch(tile);
  const popoverEst = dark
    ? fromOklch(Math.min(tileO.l + 0.04, 0.49), tileO.c, tileO.h)
    : "#ffffff";
  const grounds = [bg, panel, tile, popoverEst];
  const dir = dark ? "lighter" : "darker";
  const text = ensureContrast(dark ? "#f1f2f4" : "#1b1b1d", grounds, 7.0, dir);
  const muted = deriveByContrast(panel, grounds, 5.2, dir, 0.012);
  const status = STATUS[scheme];
  return {
    id: CUSTOM_ID,
    scheme,
    radius: custom.radius,
    glow: false,
    bg,
    panel,
    tile,
    text,
    muted,
    accent: custom.accent,
    ok: ensureContrast(
      status.ok,
      [bg, panel],
      THEME_RULES.statusContrastMin,
      dir,
    ),
    warn: ensureContrast(
      status.warn,
      [bg, panel],
      THEME_RULES.statusContrastMin,
      dir,
    ),
    danger: ensureContrast(
      status.danger,
      [bg, panel],
      THEME_RULES.statusContrastMin,
      dir,
    ),
    info: ensureContrast(
      status.info,
      [bg, panel],
      THEME_RULES.statusContrastMin,
      dir,
    ),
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
