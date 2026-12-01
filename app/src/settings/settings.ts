import {
  CUSTOM_ID,
  type CustomTheme,
  DEFAULT_CUSTOM,
  isThemeId,
  patchCustom,
  THEMES,
} from "../theme/themes.ts";

/**
 * 设置：主人「定一次、很少再动」的东西（docs/rules/06-ui.md §5）。
 * 主进程存盘、页面来改；两边都用这里的函数检查，来路不明的值一项一项查过才收。
 */

/** 菜单的三档：图标加文字、只有图标、隐藏（product.md 第 46 条） */
export type MenuMode = "full" | "icons" | "hidden";
export const MENU_MODES: readonly MenuMode[] = ["full", "icons", "hidden"];

/** 图标加文字那一档能拖到的宽度范围。上限另按窗口宽度的 20% 再收（见 renderer/shell/menu.ts） */
export const MENU_WIDTH = { min: 150, max: 1200, initial: 188 };

export interface Settings {
  /** 内置主题的编号，或 custom */
  theme: string;
  /** 自定义主题的那几样；没选自定义时也留着，切回来还在 */
  custom: CustomTheme;
  menu: {
    mode: MenuMode;
    /** 图标加文字那一档上次拖到多宽 */
    width: number;
  };
}

export const DEFAULT_SETTINGS: Settings = {
  // 出厂默认主题还没定（product.md 待定第 3 条），先用第一个
  theme: THEMES[0]?.id ?? CUSTOM_ID,
  custom: DEFAULT_CUSTOM,
  menu: { mode: "full", width: MENU_WIDTH.initial },
};

export function isMenuMode(value: unknown): value is MenuMode {
  return MENU_MODES.some((mode) => mode === value);
}

function clampWidth(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(MENU_WIDTH.max, Math.max(MENU_WIDTH.min, Math.round(value)));
}

/**
 * 把一份来路不明的改动合进当前设置。认不出的字段、类型不对的值都丢掉，不报错。
 * 页面发来的改动、存盘读回来的整份设置，都走这一条路。
 */
export function patchSettings(current: Settings, patch: unknown): Settings {
  if (typeof patch !== "object" || patch === null) return current;
  const p = patch as Record<string, unknown>;
  const next: Settings = {
    theme: current.theme,
    custom: current.custom,
    menu: { ...current.menu },
  };
  if (isThemeId(p.theme)) next.theme = p.theme;
  if (p.custom !== undefined)
    next.custom = patchCustom(current.custom, p.custom);
  if (typeof p.menu === "object" && p.menu !== null) {
    const menu = p.menu as Record<string, unknown>;
    if (isMenuMode(menu.mode)) next.menu.mode = menu.mode;
    next.menu.width = clampWidth(menu.width, next.menu.width);
  }
  return next;
}

/** 存盘读回来的东西：从默认值出发，能用的项收下，坏的项退回默认 */
export function readSettings(raw: unknown): Settings {
  return patchSettings(DEFAULT_SETTINGS, raw);
}
