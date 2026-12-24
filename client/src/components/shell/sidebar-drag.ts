import type { DragEvent as ReactDragEvent } from "react";

/**
 * 从侧栏拖到右边 dockview 版面的拖动载体（product.md 第 141 条）：
 * - dragover 期间浏览器不让读 dataTransfer.getData，所以同时记在模块状态里并写进 dataTransfer；
 * - 拖动期间给 [data-dock] 挂 data-dragging-panel，让 iframe 临时穿透指针事件，
 *   拖过插件页或工作台视图时 dockview 照样能算出落点并显示覆盖层。
 */

export const SIDEBAR_DRAG_MIME = "application/x-deskmate-panel";

let activePanelId: string | undefined;

/** 这次拖动的兜底复位（见 setDockDragging） */
let release: (() => void) | undefined;

export function setDockDragging(dragging: boolean): void {
  const dock = document.querySelector<HTMLElement>("[data-dock]");
  dock?.toggleAttribute("data-dragging-panel", dragging);
  release?.();
  release = undefined;
  if (!dragging) return;
  // 复位不能只靠拖动源自己的 dragend：把一栏拖进另一栏时源那一栏会被拆掉，已经不在文档里的元素上的 dragend 冒不到这里，
  // 标记就一直留着——所有插件页面的 iframe 都收不到鼠标，主人只会觉得「插件卡死了」。在 window 上兜一层：拖动一结束就复位
  // 晚一拍再复位：这里是捕获阶段、排在 dockview 自己处理 drop 之前，它还要读正在拖的是哪个面板
  const reset = () =>
    setTimeout(() => {
      activePanelId = undefined;
      setDockDragging(false);
    }, 0);
  const types = ["dragend", "drop"] as const;
  for (const type of types) window.addEventListener(type, reset, true);
  release = () => {
    for (const type of types) window.removeEventListener(type, reset, true);
  };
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
