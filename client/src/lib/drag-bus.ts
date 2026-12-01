import type { DragState } from "../../../server/src/contract/drag.ts";

/**
 * 一个窗口里，推送来的 drag.changed 交给要它的几处（首页面板、岛）。
 * useEvents 只接一份处理函数，这里再分发出去。
 */
const listeners = new Set<(state: DragState) => void>();

export const dragBus = {
  emit(state: DragState): void {
    for (const listen of listeners) listen(state);
  },
  subscribe(listen: (state: DragState) => void): () => void {
    listeners.add(listen);
    return () => listeners.delete(listen);
  },
};
