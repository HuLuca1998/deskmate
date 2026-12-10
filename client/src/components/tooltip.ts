/**
 * 统一悬停提示（Tooltip）的时序、定位与文案规范化（docs/rules/06-ui.md §5.6）。
 * 纯逻辑模块，供 tooltip.tsx 与单元测试共用。
 */

/** 同组首个提示的悬停延迟（ms）：避开鼠标快速划过，又远快于系统原生 title 的 ~1000ms */
export const TIP_DELAY = 420;
/** 前一个提示关闭后，在该窗口内移到相邻触发器即刻弹出且跳过进场动画（Base UI delay group） */
export const TIP_TIMEOUT = 400;
/** 触发器与提示框之间的最小间距（px），确保不贴边、绝不遮挡触发按钮 */
export const TIP_SIDE_OFFSET = 6;
/** 提示框与窗口边缘的安全边距（px），防止贴边或溢出视口 */
export const TIP_COLLISION_PADDING = 8;

export interface NormalizedTip {
  text: string;
  shortcut?: string;
}

/**
 * 整理提示文案与快捷键：
 * - 空字符串或纯空白返回 null（此时不包裹 Tooltip，避免弹出空白浮层）；
 * - 快捷键做 trim，空白时省略，不渲染空 <kbd>。
 */
export function normalizeTip(label: string | undefined, shortcut?: string): NormalizedTip | null {
  const text = label?.trim();
  if (!text) return null;
  const key = shortcut?.trim();
  return key ? { text, shortcut: key } : { text };
}
