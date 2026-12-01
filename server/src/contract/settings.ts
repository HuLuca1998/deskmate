import {
  CUSTOM_ID,
  type CustomTheme,
  DEFAULT_CUSTOM,
  isPaletteId,
  PALETTES,
  patchCustom,
} from "./theme/themes.ts";

/**
 * 设置：主人「定一次、很少再动」的东西（docs/rules/06-ui.md §5）。
 * 主进程存盘、界面来改；两边都用这里的函数检查，来路不明的值一项一项查过才收。
 * 形状改了就升存盘文件的版本号（settings-v2.json：主题拆成明暗 × 方案、加了语言）。
 */

/** 菜单的三档：图标加文字、只有图标、隐藏（product.md 第 46 条） */
export type MenuMode = "full" | "icons" | "hidden";
export const MENU_MODES: readonly MenuMode[] = ["full", "icons", "hidden"];

/** 图标加文字那一档能拖到的宽度范围。上限另按窗口宽度的 20% 再收（client 的 menu.ts） */
export const MENU_WIDTH = { min: 150, max: 1200, initial: 188 };

/** 明暗：浅色、深色、跟随系统 */
export type ColorMode = "light" | "dark" | "system";
export const COLOR_MODES: readonly ColorMode[] = ["light", "dark", "system"];

/** 界面语言（docs/rules/14-i18n.md）；system 跟随系统 */
export type Language = "zh-CN" | "en-US" | "system";
export const LANGUAGES: readonly Language[] = ["zh-CN", "en-US", "system"];

export interface Settings {
  appearance: {
    mode: ColorMode;
    /** 主题方案的 id，或 custom */
    palette: string;
  };
  /** 自定义方案的那几样；没选自定义时也留着，切回来还在 */
  custom: CustomTheme;
  language: Language;
  menu: {
    mode: MenuMode;
    /** 图标加文字那一档上次拖到多宽 */
    width: number;
  };
}

export const DEFAULT_SETTINGS: Settings = {
  // 出厂默认主题还没定（product.md 待定第 3 条），先用第一个方案、跟随系统
  appearance: { mode: "system", palette: PALETTES[0]?.id ?? CUSTOM_ID },
  custom: DEFAULT_CUSTOM,
  language: "system",
  menu: { mode: "full", width: MENU_WIDTH.initial },
};

const oneOf =
  <T>(list: readonly T[]) =>
  (value: unknown): value is T =>
    list.some((item) => item === value);

export const isMenuMode = oneOf(MENU_MODES);
export const isColorMode = oneOf(COLOR_MODES);
export const isLanguage = oneOf(LANGUAGES);

function clampWidth(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(MENU_WIDTH.max, Math.max(MENU_WIDTH.min, Math.round(value)));
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/**
 * 把一份来路不明的改动合进当前设置。认不出的字段、类型不对的值都丢掉，不报错。
 * 界面发来的改动、存盘读回来的整份设置，都走这一条路。
 */
export function patchSettings(current: Settings, patch: unknown): Settings {
  const p = record(patch);
  if (!p) return current;
  const next: Settings = {
    appearance: { ...current.appearance },
    custom: current.custom,
    language: current.language,
    menu: { ...current.menu },
  };
  const appearance = record(p.appearance);
  if (appearance) {
    if (isColorMode(appearance.mode)) next.appearance.mode = appearance.mode;
    if (isPaletteId(appearance.palette))
      next.appearance.palette = appearance.palette;
  }
  if (p.custom !== undefined)
    next.custom = patchCustom(current.custom, p.custom);
  if (isLanguage(p.language)) next.language = p.language;
  const menu = record(p.menu);
  if (menu) {
    if (isMenuMode(menu.mode)) next.menu.mode = menu.mode;
    next.menu.width = clampWidth(menu.width, next.menu.width);
  }
  return next;
}

/** 存盘读回来的东西：从默认值出发，能用的项收下，坏的项退回默认 */
export function readSettings(raw: unknown): Settings {
  return patchSettings(DEFAULT_SETTINGS, raw);
}
