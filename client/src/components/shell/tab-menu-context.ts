import { createContext, useContext, useSyncExternalStore } from "react";

/**
 * 外层 dockview 页签的共享状态与右键菜单通道：
 * - 用外部存储（useSyncExternalStore）同步置顶集合、分组顺序版本号与当前右键命中的页签，
 *   只重画页签与右侧关闭钮，不让 DockShell 或面板内容跟着白画；
 * - PanelTab 与 GroupRightActions 通过这里拿到置顶态并唤起唯一的右键菜单。
 */

export interface TabContextMenuRequest {
  panelId: string;
  x: number;
  y: number;
  /** 键盘唤起时记下触发元素，关闭菜单后把焦点还回去 */
  returnFocusTo?: HTMLElement | null;
  /** 每次打开递增，用于在已打开时切换右键目标后立刻重新定位 */
  seq: number;
}

export interface TabStoreSnapshot {
  pinned: ReadonlySet<string>;
  layoutVersion: number;
  menuPanelId: string | undefined;
}

export interface TabStore {
  getSnapshot(): TabStoreSnapshot;
  subscribe(listener: () => void): () => void;
  setPinned(next: ReadonlySet<string>): void;
  bumpLayout(): void;
  setMenuPanelId(panelId: string | undefined): void;
}

export function createTabStore(initialPinned: ReadonlySet<string> = new Set()): TabStore {
  let snapshot: TabStoreSnapshot = {
    pinned: new Set(initialPinned),
    layoutVersion: 0,
    menuPanelId: undefined,
  };
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of listeners) listener();
  };
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setPinned: (next) => {
      const sameSize = next.size === snapshot.pinned.size;
      if (sameSize && [...next].every((id) => snapshot.pinned.has(id))) return;
      snapshot = { ...snapshot, pinned: new Set(next) };
      emit();
    },
    bumpLayout: () => {
      snapshot = { ...snapshot, layoutVersion: snapshot.layoutVersion + 1 };
      emit();
    },
    setMenuPanelId: (menuPanelId) => {
      if (snapshot.menuPanelId === menuPanelId) return;
      snapshot = { ...snapshot, menuPanelId };
      emit();
    },
  };
}

export interface TabMenuChannel {
  store: TabStore;
  openMenu(req: Omit<TabContextMenuRequest, "seq">): void;
}

const EMPTY_SNAPSHOT: TabStoreSnapshot = {
  pinned: new Set(),
  layoutVersion: 0,
  menuPanelId: undefined,
};

const EMPTY_SUBSCRIBE = () => () => {};

export const TabMenuContext = createContext<TabMenuChannel | null>(null);

export function useTabMenuChannel(): TabMenuChannel | null {
  return useContext(TabMenuContext);
}

export function useTabStoreSnapshot(): TabStoreSnapshot {
  const channel = useTabMenuChannel();
  return useSyncExternalStore(
    channel ? channel.store.subscribe : EMPTY_SUBSCRIBE,
    channel ? channel.store.getSnapshot : () => EMPTY_SNAPSHOT,
  );
}
