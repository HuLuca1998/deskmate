/**
 * 终端形态与断点的纯判定逻辑（docs/adr-024-web版与三种终端.md §3）：
 * 不碰 DOM、不引 React，单元测试直接用 Node 跑。
 * 组件统一从 lib/platform.ts 读这里的结果，不在各自文件里写死断点或红绿灯宽度。
 */

export type Shell = "desktop" | "web";

/** 宽度不到这个数算窄：外层一次只露一个面板，菜单改成抽屉，工作台视图整屏盖在对话上 */
export const COMPACT_WIDTH = 720;

/** macOS 客户端左上角红绿灯右边缘到窗口左边的距离（menu.ts 配套） */
export const LIGHTS_END = 86;

/** 浏览器里左上角切换菜单按钮距左边的留白（无红绿灯） */
export const WEB_BAR_LEFT = 10;

/** 切换菜单按钮宽度（28）+ 右侧留白（6） */
const MENU_BUTTON_SPAN = 28 + 6;

/**
 * 界面按哪种外壳来画：有 preload 桥就是客户端。
 * 浏览器里地址带 ?shell=desktop 时也按客户端来画（仿客户端外壳）——给自查用：
 * 不起真客户端也能在浏览器里按客户端的尺寸看客户端那条分支（红绿灯留位、固定到桌面这些入口）。
 * 只影响画法，窗口那些功能在浏览器里照样没有。
 */
export function resolveShell(hasBridge: boolean, asked?: string | null): Shell {
  return hasBridge || asked === "desktop" ? "desktop" : "web";
}

/** 当前视口宽度是否属于手机/窄屏形态 */
export function isCompactWidth(width: number): boolean {
  return Number.isFinite(width) && width < COMPACT_WIDTH;
}

/**
 * 顶部栏最左边固定区域（客户端：红绿灯 + 切换菜单钮；浏览器：左侧留白 + 切换菜单钮）的右边缘。
 * 贴顶分组的左边缘落在这里面时，页签要往右让开（docs/rules/06-ui.md §4）。
 */
export function topbarFixedEnd(shell: Shell): number {
  return (shell === "desktop" ? LIGHTS_END : WEB_BAR_LEFT) + MENU_BUTTON_SPAN;
}

/** 只有桌面客户端（Electron）才具备的系统窗口能力 */
export function hasDesktopFeatures(shell: Shell): boolean {
  return shell === "desktop";
}

/** 视口缩减超过该像素视为移动端软键盘弹起，而非地址栏显隐 */
export const KEYBOARD_THRESHOLD = 80;

export interface VisualViewportLayout {
  height: number;
  offsetTop: number;
}

/**
 * 计算移动端软键盘弹起时的可视视口布局：
 * - 键盘弹起（innerHeight - viewportHeight > 80）时返回锁定高度与纵向偏移，防止输入框被键盘盖住或随布局滚动跳动；
 * - 未弹起或数据异常时返回 undefined，交由 CSS 100dvh 自然跟随地址栏。
 */
export function visualViewportLayout(
  innerHeight: number,
  viewportHeight: number,
  offsetTop: number,
): VisualViewportLayout | undefined {
  if (!Number.isFinite(innerHeight) || !Number.isFinite(viewportHeight) || viewportHeight <= 0) return undefined;
  if (innerHeight - viewportHeight <= KEYBOARD_THRESHOLD) return undefined;
  return {
    height: Math.round(viewportHeight),
    offsetTop: Number.isFinite(offsetTop) && offsetTop > 0 ? Math.round(offsetTop) : 0,
  };
}
