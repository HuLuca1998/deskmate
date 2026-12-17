/**
 * 存下来的 dockview 版面清理（纯逻辑，有测试）：
 * 已下线的内置面板（比如搬进设置里的 mcp）还留在老版面里时，读版面之前先从 panels、grid、
 * floatingGroups / popoutGroups 里安静地拿掉，空掉的分组一并收掉、不报错也不留空组，
 * 其余开着的面板和分屏原样保留。老版存盘里残留的置顶页签字段（pinnedTabs）读到了直接忽略剥掉。
 */

/** 已下线、不再作为 dockview 面板存在的内置面板 id */
export const RETIRED_PANELS: ReadonlySet<string> = new Set(["mcp"]);

/** 老版存盘可能携带的置顶页签字段（product.md 第 141 条已取消页签与置顶，读到时忽略并剥掉） */
const LEGACY_PINNED_TABS_KEY = "pinnedTabs";

const MENU_PANEL_ID = "menu";

type PlainObject = Record<string, unknown>;

function isRecord(value: unknown): value is PlainObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 清理单个分组状态里的已下线面板；整组空了返回 null，并记下被收掉的分组 id */
function cleanGroupData(
  data: PlainObject,
  retired: ReadonlySet<string>,
  removedGroups: Set<string>,
  remainingGroups: string[],
): PlainObject | null {
  if (!Array.isArray(data.views)) return data;
  const views = data.views.filter((v): v is string => typeof v === "string" && !retired.has(v));
  const groupId = typeof data.id === "string" ? data.id : undefined;
  if (views.length === 0) {
    if (groupId) removedGroups.add(groupId);
    return null;
  }
  if (groupId) remainingGroups.push(groupId);
  const next: PlainObject = { ...data, views };
  const active = data.activeView;
  if (typeof active !== "string" || retired.has(active) || !views.includes(active)) {
    next.activeView = views[0];
  }
  if (Array.isArray(data.tabGroups)) {
    next.tabGroups = data.tabGroups
      .map((tg) => {
        if (!isRecord(tg) || !Array.isArray(tg.panelIds)) return tg;
        const panelIds = tg.panelIds.filter((id) => typeof id === "string" && !retired.has(id));
        return panelIds.length > 0 ? { ...tg, panelIds } : null;
      })
      .filter((tg) => tg !== null);
  }
  return next;
}

/** 按比例把剩余子节点的 size 拉回到父分支的总尺寸（避免删掉一块后尺寸和严重失衡） */
function rescaleChildren(children: PlainObject[], targetSize: unknown): PlainObject[] {
  if (typeof targetSize !== "number" || !Number.isFinite(targetSize) || targetSize <= 0) return children;
  const sum = children.reduce((acc, c) => acc + (typeof c.size === "number" && c.size > 0 ? c.size : 0), 0);
  if (sum <= 0 || Math.abs(sum - targetSize) < 1) return children;
  const ratio = targetSize / sum;
  return children.map((c) => (typeof c.size === "number" ? { ...c, size: Math.round(c.size * ratio) } : c));
}

/**
 * 递归清理 dockview grid 节点树：
 * - leaf 里分组空了就返回 null
 * - branch 过滤掉空子节点；空了返回 null
 * - 非根 branch 只剩一个子节点时直接拆包，保持 dockview 树横竖交替不变形
 */
function cleanGridNode(
  node: unknown,
  retired: ReadonlySet<string>,
  removedGroups: Set<string>,
  remainingGroups: string[],
  isRoot: boolean,
): PlainObject | null {
  if (!isRecord(node)) return null;
  if (node.type === "leaf") {
    if (!isRecord(node.data)) return node;
    const cleaned = cleanGroupData(node.data, retired, removedGroups, remainingGroups);
    return cleaned ? { ...node, data: cleaned } : null;
  }
  if (node.type === "branch" && Array.isArray(node.data)) {
    const out: PlainObject[] = [];
    let dropped = false;
    for (const child of node.data) {
      const cleaned = cleanGridNode(child, retired, removedGroups, remainingGroups, false);
      if (!cleaned) {
        dropped = true;
        continue;
      }
      // 子分支拆包后若本身仍是同向分支（子分支的子节点原来是同向），把它的子节点平铺上来
      if (cleaned.type === "branch" && Array.isArray(cleaned.data) && cleaned.data.length === 1) {
        const inner = cleaned.data[0];
        if (isRecord(inner)) {
          out.push({ ...inner, size: cleaned.size });
          continue;
        }
      }
      out.push(cleaned);
    }
    if (out.length === 0) return null;
    if (!isRoot && out.length === 1) {
      const only = out[0];
      if (only) {
        // 单个叶节点直接顶替这一层子分支，继承子分支原来的尺寸
        if (only.type === "leaf") return { ...only, size: node.size };
        // 单个孙分支（与祖父同向）标记保留，由上层平铺或保留尺寸
        return { ...node, data: rescaleChildren(out, node.size) };
      }
    }
    const finalChildren = dropped ? rescaleChildren(out, node.size) : out;
    // 若非根子节点里出现嵌套的单子分支（两层都只剩一层）再铺平一次
    const flattened: PlainObject[] = [];
    for (const item of finalChildren) {
      if (item.type === "branch" && Array.isArray(item.data) && item.data.length === 1) {
        const onlyChild = item.data[0];
        if (isRecord(onlyChild) && onlyChild.type === "branch" && Array.isArray(onlyChild.data)) {
          flattened.push(...rescaleChildren(onlyChild.data.filter(isRecord), item.size));
          continue;
        }
      }
      flattened.push(item);
    }
    return { ...node, data: flattened };
  }
  return node;
}

function cleanFloatingList(
  list: unknown,
  retired: ReadonlySet<string>,
  removedGroups: Set<string>,
  remainingGroups: string[],
): unknown[] | undefined {
  if (!Array.isArray(list)) return undefined;
  const out: unknown[] = [];
  for (const entry of list) {
    if (!isRecord(entry)) continue;
    if (isRecord(entry.data)) {
      const cleaned = cleanGroupData(entry.data, retired, removedGroups, remainingGroups);
      if (cleaned) out.push({ ...entry, data: cleaned });
      continue;
    }
    if (isRecord(entry.grid) && isRecord(entry.grid.root)) {
      const root = cleanGridNode(entry.grid.root, retired, removedGroups, remainingGroups, true);
      if (root) out.push({ ...entry, grid: { ...entry.grid, root } });
      continue;
    }
    out.push(entry);
  }
  return out;
}

/**
 * 从存下来的 dockview 版面里收掉已下线的面板（默认 `RETIRED_PANELS`）。
 * 没命中任何已下线面板时原样返回（引用不变）；删空了返回 null，让调用方退回默认版面。
 */
export function pruneRetiredPanels(raw: unknown, retired: ReadonlySet<string> = RETIRED_PANELS): unknown {
  if (retired.size === 0 || !isRecord(raw) || !isRecord(raw.panels) || !isRecord(raw.grid)) return raw;
  const panelKeys = Object.keys(raw.panels);
  if (!panelKeys.some((id) => retired.has(id))) return raw;

  const panels: PlainObject = {};
  for (const id of panelKeys) {
    if (!retired.has(id)) panels[id] = raw.panels[id];
  }
  if (Object.keys(panels).length === 0) return null;

  const removedGroups = new Set<string>();
  const remainingGroups: string[] = [];
  const root = cleanGridNode(raw.grid.root, retired, removedGroups, remainingGroups, true);
  if (!root) return null;

  const next: PlainObject = {
    ...raw,
    panels,
    grid: { ...raw.grid, root },
  };
  if (typeof raw.activeGroup === "string" && removedGroups.has(raw.activeGroup)) {
    if (remainingGroups.length > 0) next.activeGroup = remainingGroups[0];
    else delete next.activeGroup;
  }
  const floating = cleanFloatingList(raw.floatingGroups, retired, removedGroups, remainingGroups);
  if (floating !== undefined) next.floatingGroups = floating;
  const popout = cleanFloatingList(raw.popoutGroups, retired, removedGroups, remainingGroups);
  if (popout !== undefined) next.popoutGroups = popout;
  delete next[LEGACY_PINNED_TABS_KEY];

  return next;
}

/** 交给 dockview.fromJSON 之前剥掉老版存盘里残留的扩展字段（如 pinnedTabs），安静忽略不报错 */
export function stripSavedDockExtras(layout: PlainObject): PlainObject {
  if (!(LEGACY_PINNED_TABS_KEY in layout)) return layout;
  const { [LEGACY_PINNED_TABS_KEY]: _drop, ...rest } = layout;
  return rest;
}

/**
 * 启动时读完版面后，第一屏停在哪个面板（product.md 第 127 条：重启后和上次关闭时一样）。
 * - 版面没恢复出来（第一次打开、存盘读不了）：停在首页，首页由默认版面给（第 34 条）。
 * - 恢复出来了：上次停在哪个内容面板就还停在哪；主人关掉的首页不补回来。
 * - 恢复出来但一个内容面板都没有：补一个首页（`addHome`），不让窗口只剩菜单。
 * - 上次焦点在菜单上（主人最后点的是左边菜单，打开插件页、对话都是这样）：停在内容组上次露着的那页，
 *   不回首页——否则每次重开都回到首页（客户端关久了会销毁重建，adr-035，这时最明显）。
 * `panelIds` 是版面里现有的全部面板，`activeId` 是 dockview 恢复出来的当前面板，
 * `shownIds` 是各个组恢复出来露着的那页（按组的顺序）。
 */
export function startupPanel(
  restored: boolean,
  panelIds: readonly string[],
  activeId: string | undefined,
  shownIds: readonly string[] = [],
): { addHome: boolean; active: string } {
  const content = panelIds.filter((id) => id !== MENU_PANEL_ID);
  if (!restored || content.length === 0) return { addHome: !content.includes("home"), active: "home" };
  if (activeId !== undefined && content.includes(activeId)) return { addHome: false, active: activeId };
  const shown = shownIds.find((id) => content.includes(id));
  if (shown !== undefined) return { addHome: false, active: shown };
  return { addHome: false, active: content.includes("home") ? "home" : (content[0] as string) };
}
