import { ISLAND_GRID_LIMITS, ISLAND_SIZES, type IslandSize } from "./island.ts";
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
 * 只是多了一组带默认值的字段（灵动岛）不升：旧文件里没有，读回来就是默认值。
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

/** 灵动岛宠物形象（product.md 第 54、76 条）：团子、小猫、绒绒 */
export type PetSkinId = "mochi" | "kitten" | "fluff";
export const PET_SKINS: readonly PetSkinId[] = ["mochi", "kitten", "fluff"];

/** 灵动岛（product.md 第 24、28、43、72、76、86 条） */
export interface IslandSettings {
  /** 是否在屏幕顶部显示灵动岛（默认开；关闭仅隐藏灵动岛，不影响主窗口、插件和后台服务） */
  enabled: boolean;
  /** 收起时的大小档 */
  size: IslandSize;
  /** 固定展开：不用悬停也一直展开着 */
  expanded: boolean;
  /** 岛上组件的不透明度，30%～100%：再低字就看不清了 */
  opacity: number;
  /** 展开面板的背景：透明（组件各自浮在桌面上）或铺一层面板底色 */
  background: "clear" | "panel";
  cols: number;
  rows: number;
  /** 收起时顶部常驻显示的行数（0～rows，product.md 第 72 条）；0 为收起不显示组件 */
  pinnedRows: number;
  /** 灵动岛宠物开关（product.md 第 76 条） */
  pet: boolean;
  /** 宠物形象皮肤 */
  petSkin: PetSkinId;
}

export const ISLAND_BACKGROUNDS: readonly IslandSettings["background"][] = [
  "clear",
  "panel",
];
export const OPACITY = { min: 0.3, max: 1 };

/** 通用运行设置（product.md 第 33、43、81 条） */
export interface GeneralSettings {
  /** 登录 macOS 时自动启动 */
  launchAtLogin: boolean;
  /** 启动时静默驻留灵动岛，不弹出客户端主窗口 */
  startHidden: boolean;
  /** 保持在线：开着时阻止电脑因闲置自动休眠（默认开） */
  keepAwake: boolean;
  /** 隐藏系统顶部菜单栏的团子图标 */
  hideMenubarIcon: boolean;
}

export interface Settings {
  general: GeneralSettings;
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
    /** 固定到侧边栏外层的插件面板 id（默认空，全部聚合在「插件」入口里，product.md 第 82 条） */
    pinnedPlugins: string[];
  };
  island: IslandSettings;
}

export const DEFAULT_SETTINGS: Settings = {
  general: {
    launchAtLogin: false,
    startHidden: false,
    keepAwake: true,
    hideMenubarIcon: false,
  },
  // 出厂默认主题还没定（product.md 待定第 3 条），先用第一个方案、跟随系统
  appearance: { mode: "system", palette: PALETTES[0]?.id ?? CUSTOM_ID },
  custom: DEFAULT_CUSTOM,
  language: "system",
  menu: { mode: "full", width: MENU_WIDTH.initial, pinnedPlugins: [] },
  island: {
    enabled: true,
    size: "m",
    expanded: false,
    opacity: 0.92,
    background: "clear",
    cols: 8,
    rows: 3,
    pinnedRows: 0,
    pet: true,
    petSkin: "mochi",
  },
};

const oneOf =
  <T>(list: readonly T[]) =>
  (value: unknown): value is T =>
    list.some((item) => item === value);

export const isMenuMode = oneOf(MENU_MODES);
export const isColorMode = oneOf(COLOR_MODES);
export const isLanguage = oneOf(LANGUAGES);
export const isIslandSize = oneOf(ISLAND_SIZES);
export const isPetSkin = oneOf(PET_SKINS);
const isIslandBackground = oneOf(ISLAND_BACKGROUNDS);

function clampWidth(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(MENU_WIDTH.max, Math.max(MENU_WIDTH.min, Math.round(value)));
}

/** 整数、夹在范围里；不是数就不改 */
function clampInt(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** 不透明度：两位小数、夹在 30%～100% */
function clampOpacity(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(
    OPACITY.max,
    Math.max(OPACITY.min, Math.round(value * 100) / 100),
  );
}

const PINNED_PLUGIN_ID = /^[A-Za-z][A-Za-z0-9_-]{1,47}$/;
const MAX_PINNED_PLUGINS = 32;

function readPinnedPlugins(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  for (const item of value) {
    if (
      typeof item === "string" &&
      PINNED_PLUGIN_ID.test(item) &&
      !out.includes(item)
    ) {
      out.push(item);
      if (out.length >= MAX_PINNED_PLUGINS) break;
    }
  }
  return out;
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
    general: { ...current.general },
    appearance: { ...current.appearance },
    custom: current.custom,
    language: current.language,
    menu: {
      ...current.menu,
      pinnedPlugins: [...current.menu.pinnedPlugins],
    },
    island: { ...current.island },
  };
  const general = record(p.general);
  if (general) {
    if (typeof general.launchAtLogin === "boolean")
      next.general.launchAtLogin = general.launchAtLogin;
    if (typeof general.startHidden === "boolean")
      next.general.startHidden = general.startHidden;
    if (typeof general.keepAwake === "boolean")
      next.general.keepAwake = general.keepAwake;
    if (typeof general.hideMenubarIcon === "boolean")
      next.general.hideMenubarIcon = general.hideMenubarIcon;
  }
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
    const pinned = readPinnedPlugins(menu.pinnedPlugins);
    if (pinned !== undefined) next.menu.pinnedPlugins = pinned;
  }
  const island = record(p.island);
  if (island) {
    const n = next.island;
    if (typeof island.enabled === "boolean") n.enabled = island.enabled;
    if (isIslandSize(island.size)) n.size = island.size;
    if (typeof island.expanded === "boolean") n.expanded = island.expanded;
    n.opacity = clampOpacity(island.opacity, n.opacity);
    if (isIslandBackground(island.background)) n.background = island.background;
    const g = ISLAND_GRID_LIMITS;
    n.cols = clampInt(island.cols, g.minCols, g.maxCols, n.cols);
    n.rows = clampInt(island.rows, g.minRows, g.maxRows, n.rows);
    // 常驻行数不能超过总行数；总行数调小时跟着收紧
    n.pinnedRows = clampInt(
      island.pinnedRows,
      0,
      n.rows,
      Math.min(n.pinnedRows, n.rows),
    );
    if (typeof island.pet === "boolean") n.pet = island.pet;
    if (isPetSkin(island.petSkin)) n.petSkin = island.petSkin;
  }
  return next;
}

/** 存盘读回来的东西：从默认值出发，能用的项收下，坏的项退回默认 */
export function readSettings(raw: unknown): Settings {
  return patchSettings(DEFAULT_SETTINGS, raw);
}
