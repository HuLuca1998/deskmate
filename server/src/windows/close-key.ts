/**
 * ⌘W 交给谁（product.md 第 59 条 2026-12-07）：
 * - 客户端窗口在前：交给界面关当前面板（只剩最后一个时界面自己收起窗口，收回灵动岛）；
 * - 别的窗口在前（固定到桌面的小窗口、组件库）：照系统习惯关那个窗口；
 * - 没有窗口在前：什么都不做。
 * 菜单的快捷键先于页面拿到按键，焦点在插件的 iframe 里也一样，所以放在应用菜单里而不是页面里听。
 */
export type CloseKeyTarget = "panel" | "window" | "none";

export function closeKeyTarget<W>(
  focused: W | null | undefined,
  client: W | null | undefined,
): CloseKeyTarget {
  if (focused === null || focused === undefined) return "none";
  return focused === client ? "panel" : "window";
}
