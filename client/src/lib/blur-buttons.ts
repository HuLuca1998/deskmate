/**
 * 鼠标点过的按钮不留焦点。macOS 上 Chromium 点按钮也会给它焦点；之后随便按一个键（Esc、快捷键），
 * Chromium 就认定在用键盘，给这个按钮画出焦点环——没按 Tab 却出现一圈蓝框（用户 2026-12-04 截图）。
 * 用键盘按 Enter、空格点的（click 的 detail 是 0）照旧留着焦点，键盘用户的位置不丢。
 */

interface Focused {
  tagName: string;
  isContentEditable?: boolean;
  getAttribute(name: string): string | null;
  contains?(other: unknown): boolean;
  blur?(): void;
}

/** 点一下就完事的东西才放：按钮、链接、标签页、菜单项、开关这类 */
const TAGS = new Set(["BUTTON", "A", "SUMMARY"]);
const ROLES = new Set([
  "button",
  "link",
  "tab",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "switch",
  "checkbox",
  "radio",
  "treeitem",
]);

/**
 * 这个元素要不要放掉焦点：只放点一下就完事的（白名单）。打字的地方、iframe、滑杆（点完还要按方向键）、
 * 对话框本身（点它里面的空白，焦点不能掉回页面）都不在单子上
 */
export function shouldDrop(el: Focused | null | undefined): boolean {
  if (!el || el.isContentEditable) return false;
  const role = el.getAttribute("role");
  return role ? ROLES.has(role) : TAGS.has(el.tagName);
}

/**
 * 装上：鼠标点完（detail > 0）、焦点还在点的那个东西上时放掉；返回卸载函数。
 * 点了之后焦点已经挪走的（下拉菜单、对话框接过去了）不碰，免得它们的键盘操作断掉
 */
interface Click {
  detail?: number;
  target?: unknown;
}
interface Clicks {
  addEventListener(type: "click", fn: (e: Click) => void): void;
  removeEventListener(type: "click", fn: (e: Click) => void): void;
}

export function blurAfterMouseClick(target: Clicks, doc: { activeElement: unknown }): () => void {
  const onClick = (e: Click) => {
    if ((e.detail ?? 0) === 0) return;
    const el = doc.activeElement as Focused | null;
    if (shouldDrop(el) && el?.contains?.(e.target)) el.blur?.();
  };
  target.addEventListener("click", onClick);
  return () => target.removeEventListener("click", onClick);
}
