import type { DragEvent as ReactDragEvent } from "react";

/**
 * 从侧栏拖到右边 dockview 版面的拖动载体（product.md 第 141 条）：
 * - dragover 期间浏览器不让读 dataTransfer.getData，所以同时记在模块状态里并写进 dataTransfer；
 * - 拖动期间给 [data-dock] 挂 data-dragging-panel，让 iframe 临时穿透指针事件，
 *   拖过插件页或工作台视图时 dockview 照样能算出落点并显示覆盖层。
 */

export const SIDEBAR_DRAG_MIME = "application/x-deskmate-panel";

let activePanelId: string | undefined;

export function setDockDragging(dragging: boolean): void {
  const dock = document.querySelector<HTMLElement>("[data-dock]");
  if (!dock) return;
  dock.toggleAttribute("data-dragging-panel", dragging);
}

export function startSidebarDrag(event: ReactDragEvent<HTMLElement>, panelId: string): void {
  activePanelId = panelId;
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData(SIDEBAR_DRAG_MIME, panelId);
  event.dataTransfer.setData("text/plain", panelId);
  setDockDragging(true);
}

export function endSidebarDrag(): void {
  activePanelId = undefined;
  setDockDragging(false);
}

/** 从 dockview 的 dragover / drop 原生事件里认出是不是侧栏拖过来的面板 */
export function readSidebarDrag(nativeEvent: DragEvent | PointerEvent): string | undefined {
  if (activePanelId) return activePanelId;
  if (typeof DragEvent !== "undefined" && nativeEvent instanceof DragEvent && nativeEvent.dataTransfer) {
    const direct = nativeEvent.dataTransfer.getData(SIDEBAR_DRAG_MIME);
    if (direct) return direct;
  }
  return undefined;
}
