import type { Shell } from "../../../lib/platform-rules.ts";

/**
 * 会话工作台视图快捷键（docs/adr-023-会话工作台.md §4，adr-024 §3）：
 * - macOS 客户端（desktop）：⌘1…⌘9，和主流 IDE 工具窗口一致。
 * - 浏览器（web）：⌘1…⌘9 是浏览器切换标签页的保留快捷键，改绑 ⌥1…⌥9（Alt+1…9），
 *   并在焦点位于输入框时让位给输入法/特殊字符，不抢浏览器标签页切换。
 */

export interface ViewShortcut {
  digit: number;
  label: string;
}

export interface ShortcutKeyEvent {
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey?: boolean;
  key: string;
  code?: string;
  /** 当前焦点是否在输入框 / 文本域 / 可编辑区域内 */
  editable?: boolean;
}

/** 最多为前 9 个视图分配数字快捷键 */
export const SHORTCUT_MAX = 9;

/** 第 index（0 起）个视图的快捷键展示文本；超出 9 个返回 undefined */
export function workbenchShortcut(index: number, shell: Shell): ViewShortcut | undefined {
  if (!Number.isInteger(index) || index < 0 || index >= SHORTCUT_MAX) return undefined;
  const digit = index + 1;
  return {
    digit,
    label: shell === "desktop" ? `⌘${digit}` : `⌥${digit}`,
  };
}

/** 从按键事件中解析 1…9 数字（macOS 下 Option+数字会把 event.key 变成 ¡™£，所以优先看 event.code） */
function readDigit(event: Pick<ShortcutKeyEvent, "key" | "code">): number | undefined {
  const fromCode = event.code ? /^Digit([1-9])$/.exec(event.code) : null;
  if (fromCode) return Number(fromCode[1]);
  if (/^[1-9]$/.test(event.key)) return Number(event.key);
  return undefined;
}

/** 判断按键事件是否命中某个工作台视图快捷键；命中返回 0 起下标，否则 undefined */
export function matchWorkbenchShortcut(event: ShortcutKeyEvent, shell: Shell): number | undefined {
  if (event.shiftKey) return undefined;
  const digit = readDigit(event);
  if (digit === undefined) return undefined;
  if (shell === "desktop") {
    if (!event.metaKey || event.ctrlKey || event.altKey) return undefined;
    return digit - 1;
  }
  // 浏览器里用 ⌥1…⌥9：不抢 ⌘1…⌘9 切标签页，焦点在可编辑框里时让位给输入
  if (event.editable) return undefined;
  if (!event.altKey || event.metaKey || event.ctrlKey) return undefined;
  return digit - 1;
}
