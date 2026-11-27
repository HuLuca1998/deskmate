import type { Rect } from "./geometry";
import type { Placement } from "./grid";
import type { Size, Tier, TierId } from "./sizes";

/** 可以在测试客户端里现场调的几样 */
export interface Settings {
  /** 收起时的尺寸档位 */
  restId: TierId;
  /** 展开面板的列数、行数 */
  cols: number;
  rows: number;
  /** 岛的底色不透明度，0.3～1 */
  alpha: number;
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
  info: string[];
}

/** 岛页面要画的数据：两个状态在岛窗口内的位置，和面板里摆了哪些模块 */
export interface IslandLayout {
  rest: Rect;
  hover: Rect;
  alpha: number;
  grid: { cell: number; gap: number; pad: number; cols: number; rows: number };
  modules: Placement[];
}

/** 一次形变：岛和客户端窗口在舞台窗口内的位置 */
export interface Morph {
  island: Rect;
  target: Rect;
  model: ClientModel;
}
