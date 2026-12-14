import type { DockviewPanelApi } from "dockview-react";
import { useEffect, useState, useSyncExternalStore } from "react";

/**
 * 分组标题栏右边的「工具挂点」（product.md 第 141、142 条）：顶上一行既写标题、又放当前面板的工具，
 * 画布里只剩内容。标题栏（GroupRightActions）登记每个分组的挂点，面板拿到自己所在分组的挂点后用 portal 挂上去；
 * 同一分组里缓存着的面板都还挂在 DOM 上，只有当前显示的那一个能拿到挂点，免得几个面板往同一处挂。
 */

const slots = new Map<string, HTMLElement>();
const listeners = new Set<() => void>();
let version = 0;

function emit() {
  version += 1;
  for (const fn of listeners) fn();
}

/** 标题栏挂上 / 卸下挂点时调 */
export function setGroupToolsSlot(groupId: string, el: HTMLElement | null) {
  if (el) {
    if (slots.get(groupId) === el) return;
    slots.set(groupId, el);
  } else {
    if (!slots.has(groupId)) return;
    slots.delete(groupId);
  }
  emit();
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** 面板这一侧：自己正显示着时返回所在分组的挂点，否则 null */
export function useGroupToolsSlot(api: DockviewPanelApi | undefined): HTMLElement | null {
  useSyncExternalStore(
    subscribe,
    () => version,
    () => version,
  );
  const [groupId, setGroupId] = useState(() => api?.group?.id);
  const [visible, setVisible] = useState(() => api?.isVisible ?? false);
  useEffect(() => {
    if (!api) return;
    setGroupId(api.group?.id);
    setVisible(api.isVisible);
    const subs = [
      api.onDidVisibilityChange((e) => setVisible(e.isVisible)),
      api.onDidGroupChange(() => setGroupId(api.group?.id)),
    ];
    return () => {
      for (const s of subs) s.dispose();
    };
  }, [api]);
  if (!api || !visible || !groupId) return null;
  return slots.get(groupId) ?? null;
}
