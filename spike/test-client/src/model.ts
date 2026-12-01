import type { Rect } from "./geometry";
import type { Placed } from "./grid";
import type { CatalogEntry } from "./modules";
import type { Size, Tier, TierId } from "./sizes";
import type { CustomTheme } from "./themes";

/**
 * 模块的材质：
 * web     —— 半透明底色，纯网页技术，没有模糊
 * regular —— 液态玻璃（原生，macOS 26 起）
 * clear   —— 更通透的液态玻璃（原生）
 * blur    —— 经典毛玻璃（原生）
 */
export type Material = "web" | "regular" | "clear" | "blur";

/** 打开客户端时可以先亮出的面板：首页、摆模块的「布局」、「设置」 */
export type Page = "home" | "layout" | "settings";

/** 可以在测试客户端里现场调的几样 */
export interface Settings {
  /** 收起时的尺寸档位 */
  restId: TierId;
  /** 展开面板的列数、行数 */
  cols: number;
  rows: number;
  /** 模块底色的不透明度，0.3～1 */
  alpha: number;
  material: Material;
  /** 展开面板的背景：null 是透明，否则是 "#rrggbb" */
  background: string | null;
  /** 客户端用哪个主题：内置主题的编号，或 "custom" */
  theme: string;
  /** 自定义主题里用户调的那几样 */
  custom: CustomTheme;
  /** 模拟刘海摄像头：没有刘海的屏幕上，在岛正中画一块挡住宠物的黑区 */
  camera: boolean;
}

export interface GridInfo {
  cell: number;
  gap: number;
  pad: number;
  minCols: number;
  maxCols: number;
  minRows: number;
  maxRows: number;
}

/** 客户端窗口（以及舞台里的假窗口）要画的全部数据 */
export interface ClientModel {
  settings: Settings;
  staticTiers: Tier[];
  grid: GridInfo;
  /** 当前列数行数下展开面板的像素大小 */
  panel: Size;
  /** 原生毛玻璃模块有没有加载上，以及一句说明 */
  glass: { loaded: boolean; note: string };
  /** 用户摆好的模块 */
  layout: Placed[];
  /** 模块库：可以往面板里放的全部模块 */
  catalog: CatalogEntry[];
  /** 打开时先亮出哪个面板 */
  page: Page;
  /** 自测、截图这类脚本在跑：不读不写存下来的版面，从默认版面开始 */
  scripted: boolean;
  /** 岛是不是被固定成展开的样子（方便边摆边看） */
  pinned: boolean;
  info: string[];
}

/** 岛页面要画的数据：两个状态在岛窗口内的位置，和面板里摆了哪些模块 */
export interface IslandLayout {
  rest: Rect;
  hover: Rect;
  alpha: number;
  grid: { cell: number; gap: number; pad: number; cols: number; rows: number };
  modules: Placed[];
  catalog: CatalogEntry[];
  /** 模块背后是不是垫了原生玻璃——垫了的话网页这层的底色要调淡 */
  glass: boolean;
  /** 展开面板的背景色，null 是透明。垫了原生玻璃时由原生层画，否则网页层自己画 */
  background: string | null;
  /** 背景是浅色时，玻璃上的字要换成深色 */
  lightBackground: boolean;
  /** 固定展开：鼠标不在上面也保持展开 */
  pinned: boolean;
  /** 客户端的首页正在编辑：岛上每个模块多一个删除，并等着接拖过来的组件 */
  editing: boolean;
  /** 岛正中被摄像头挡住的宽度，0 是没有（没刘海、也没开模拟） */
  camera: number;
  /** 岛上宠物画多大 */
  petSize: number;
  /** 跟随当前主题的几样点缀色，让灵动岛和客户端色相呼应 */
  accent?: string;
  ok?: string;
  danger?: string;
}

/** 一次形变：岛和客户端窗口在舞台窗口内的位置 */
export interface Morph {
  island: Rect;
  target: Rect;
  model: ClientModel;
  /** 关闭客户端时抓取的窗口最后一帧快照，避免内容一帧闪没 */
  snapshot?: string;
}
