import type { PanelMeta } from "./panels.ts";

/**
 * 侧边栏插件聚合与固定外层（product.md 第 82 条）：
 * 默认所有插件菜单项都收在「插件」入口里；被用户固定到外层的插件菜单项直接排在侧边栏主列表里，
 * 浮层列表里仍可一眼看到全部插件并随时切换固定 / 取消固定。
 */
export interface PartitionedPlugins {
  /** 固定到侧边栏外层的插件面板（按 pinnedIds 的顺序） */
  pinned: PanelMeta[];
  /** 未固定、聚合在「插件」浮层里的插件面板 */
  grouped: PanelMeta[];
  /** 固定集合（供浮层判断图标态） */
  pinnedSet: ReadonlySet<string>;
}

export function partitionPluginPanels(all: readonly PanelMeta[], pinnedIds: readonly string[]): PartitionedPlugins {
  const byId = new Map(all.map((p) => [p.id, p]));
  const pinned: PanelMeta[] = [];
  const pinnedSet = new Set<string>();
  for (const id of pinnedIds) {
    const panel = byId.get(id);
    if (panel && !pinnedSet.has(id)) {
      pinned.push(panel);
      pinnedSet.add(id);
    }
  }
  const grouped = all.filter((p) => !pinnedSet.has(p.id));
  return { pinned, grouped, pinnedSet };
}

/** 切换某个插件菜单项是否固定到侧边栏外层（纯函数，不改原数组） */
export function togglePinnedPlugin(pinnedIds: readonly string[], panelId: string): string[] {
  if (pinnedIds.includes(panelId)) {
    return pinnedIds.filter((id) => id !== panelId);
  }
  return [...pinnedIds, panelId];
}
