import path from "node:path";

/** 一块玻璃的位置：以窗口内容区左上角为原点，和网页里的坐标一致 */
export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
  /**
   * 给了就画成纯色块而不是玻璃：[红, 绿, 蓝, 不透明度]，各 0～1。
   * 数组里靠前的在下面，所以背景色块要排在最前。
   */
  fill?: [number, number, number, number];
  /** 纯色块只圆下面两个角 */
  bottomOnly?: boolean;
}

/**
 * regular —— 液态玻璃（macOS 26 起，控制中心用的那种）
 * clear   —— 更通透的液态玻璃
 * blur    —— 经典毛玻璃（NSVisualEffectView），任何系统都有
 */
export type GlassStyle = "regular" | "clear" | "blur";

export interface GlassInfo {
  /** 这台机器的系统有没有液态玻璃 */
  glassAvailable: boolean;
  osVersion: string;
}

export interface RegionsResult {
  /** 实际用上的是哪一种：系统太旧时 regular / clear 会退回 blur */
  kind: "glass" | "blur";
  count: number;
}

interface Native {
  describe(): GlassInfo;
  setRegions(
    handle: Buffer,
    regions: Region[],
    style: GlassStyle,
    visible: boolean,
  ): RegionsResult;
  setVisible(handle: Buffer, visible: boolean, durationMs: number): void;
  clear(handle: Buffer): void;
}

const native = require(
  path.join(__dirname, "..", "build", "glass.node"),
) as Native;

/** 查这台机器支持什么 */
export function describe(): GlassInfo {
  return native.describe();
}

/**
 * 把窗口里的玻璃块换成给定的这一组。
 * handle 是 BrowserWindow.getNativeWindowHandle() 的返回值；窗口必须是透明的。
 */
export function setRegions(
  handle: Buffer,
  regions: Region[],
  style: GlassStyle,
  visible: boolean,
): RegionsResult {
  return native.setRegions(handle, regions, style, visible);
}

/** 淡入或淡出所有玻璃块 */
export function setVisible(
  handle: Buffer,
  visible: boolean,
  durationMs: number,
): void {
  native.setVisible(handle, visible, durationMs);
}

/** 拿掉所有玻璃块 */
export function clear(handle: Buffer): void {
  native.clear(handle);
}
