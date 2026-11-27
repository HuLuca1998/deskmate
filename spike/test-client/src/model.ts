import type { Rect } from "./geometry";
import type { Tier, TierId } from "./sizes";

/** 可以在测试客户端里现场调的三样 */
export interface Settings {
  restId: TierId;
  hoverId: TierId;
  /** 岛的底色不透明度，0.3～1 */
  alpha: number;
}

/** 客户端窗口（以及舞台里的假窗口）要画的全部数据 */
export interface ClientModel {
  settings: Settings;
  staticTiers: Tier[];
  hoverTiers: Tier[];
  info: string[];
}

/** 岛页面要画的数据：两个状态在岛窗口内的位置 */
export interface IslandLayout {
  rest: Rect;
  hover: Rect;
  hoverId: TierId;
  alpha: number;
}

/** 一次形变：岛和客户端窗口在舞台窗口内的位置 */
export interface Morph {
  island: Rect;
  target: Rect;
  model: ClientModel;
}
