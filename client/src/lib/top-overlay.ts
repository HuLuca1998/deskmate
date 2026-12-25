/**
 * 现在盖在最上面的那一层对话框 / 菜单（没有回 undefined）：⌘W 这类「关当前这个」的快捷键先关它。
 * 认的是无障碍角色（dialog、alertdialog、menu）且真的开着；同时开了几层（对话框里再弹确认框）取文档里最后一个，
 * 弹层都是后开的后挂。只读 DOM，不认具体是哪个组件。
 */
interface Attrs {
  getAttribute(name: string): string | null;
}

export function topOverlay<T extends Attrs>(doc: { querySelectorAll(selectors: string): Iterable<T> }): T | undefined {
  const open = [...doc.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="menu"]')].filter(
    // 正在收的不算（两套控件库各有各的写法：data-state="closed"，或带着 data-closed / data-ending-style）
    (el) =>
      el.getAttribute("data-state") !== "closed" &&
      el.getAttribute("data-closed") === null &&
      el.getAttribute("data-ending-style") === null &&
      el.getAttribute("aria-hidden") !== "true",
  );
  return open.at(-1);
}
