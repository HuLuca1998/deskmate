import type { Dock, WorkbenchSlot } from "../../../../../server/src/contract/workbench.ts";

/**
 * 工作台里的视图停在哪、开在哪、复位多大、拖拽碰壁与窄屏自动收起恢复（docs/adr-023 §3.4）。
 * 全是纯函数，不碰 DOM，workbench.tsx 照着结果去动 dockview 或盖层抽屉。
 */

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type Size = Pick<Box, "width" | "height">;

/** 对话的保底：再小就不把新的一边停靠进来，改为盖在对话上 */
export const CHAT_MIN = { width: 380, height: 220 };
/** 视图自己的保底 */
export const VIEW_MIN = { width: 200, height: 140 };
/**
 * 工作台宽度低于这个值时，左右工具视图统一以盖层抽屉滑入，不再硬挤对话：
 * 低于 640 时即使只开一个 240 的侧栏，对话也只剩不到 400（贴近 380 保底），盖层体验远好于强行分栏。
 */
export const OVERLAY_WIDTH = 640;
/** 盖层至少在对话那一侧留出这么宽的暗色遮罩，点对话随时收回 */
export const OVERLAY_MARGIN = 48;
/** 没记过位置时的默认大小：左边是定宽的树，右边、下面按可用空间的比例 */
export const DEFAULT_SIZE = { left: 240, right: 0.42, bottom: 0.32 } as const;
/** 相邻两组之间有 1 像素的缝，比位置时让一点 */
const GAP = 2;

/** 这一组在对话的哪一边：整个在左边算左，整个在右边算右，其余（下面、上面）都算下 */
export function dockOf(view: Box, chat: Box): Dock {
  if (view.left + view.width <= chat.left + GAP) return "left";
  if (view.left >= chat.left + chat.width - GAP) return "right";
  return "bottom";
}

/** 关掉时记下的位置 */
export function slotOf(view: Box, chat: Box): WorkbenchSlot {
  const dock = dockOf(view, chat);
  return { dock, size: Math.round(dock === "bottom" ? view.height : view.width) };
}

/** 这一边的默认大小（按参照尺寸算）：用于初始打开和双击分隔缝复位 */
export function defaultSideSize(dock: Dock, reference: Size): number {
  const across = dock === "bottom" ? "height" : "width";
  const preset = DEFAULT_SIZE[dock];
  const raw = preset < 1 ? reference[across] * preset : preset;
  const maxRoom = Math.max(VIEW_MIN[across], reference[across] - CHAT_MIN[across]);
  return Math.round(Math.min(maxRoom, Math.max(VIEW_MIN[across], raw)));
}

/**
 * 在对话的这一边另起一组该多大；对话让不出来给 undefined。
 * chat 是对话那一组现在的大小——新的一组是从它身上切出来的。
 */
export function sideSize(dock: Dock, chat: Size, remembered?: number): number | undefined {
  const across = dock === "bottom" ? "height" : "width";
  const room = chat[across] - CHAT_MIN[across];
  if (!(room >= VIEW_MIN[across])) return undefined;
  const preset = DEFAULT_SIZE[dock];
  const want = remembered ?? (preset < 1 ? chat[across] * preset : preset);
  return Math.round(Math.min(room, Math.max(VIEW_MIN[across], want)));
}

/** 盖层抽屉的大小：尽量用记住的或默认值，但至少保留 OVERLAY_MARGIN 露出对话遮罩方便点击收回 */
export function overlaySize(dock: Dock, container: Size, remembered?: number): number {
  const across = dock === "bottom" ? "height" : "width";
  const total = Number.isFinite(container[across]) ? container[across] : VIEW_MIN[across];
  const preset = DEFAULT_SIZE[dock];
  const want = remembered ?? (preset < 1 ? total * preset : preset);
  const maxAllowed = Math.max(VIEW_MIN[across], total - OVERLAY_MARGIN);
  return Math.round(Math.min(maxAllowed, Math.max(VIEW_MIN[across], want)));
}

export interface OpenView {
  id: string;
  dock: Dock;
}

export type OpenPlan =
  /** 那一边已经有停靠视图：叠进它那一组 */
  | { kind: "within"; reference: string }
  /** 停靠在对话这一边另起一组 */
  | { kind: "side"; dock: Dock; size: number }
  /** 空间不够或工作台处于中等窄档：从这一边作为盖层滑进来 */
  | { kind: "overlay"; dock: Dock; size: number };

/**
 * 决定打开一个视图时是叠进已有停靠组、新开停靠组，还是作为盖层滑入。
 * container 传入工作台容器尺寸；不传时按 chat 尺寸判断。
 */
export function planOpen(
  open: readonly OpenView[],
  chat: Size,
  slot: WorkbenchSlot | undefined,
  fallback: Dock,
  container?: Size,
): OpenPlan {
  const dock = slot?.dock ?? fallback;
  const host = container ?? chat;
  const forceOverlay = dock === "bottom" ? host.height < CHAT_MIN.height + VIEW_MIN.height : host.width < OVERLAY_WIDTH;
  if (forceOverlay) {
    return { kind: "overlay", dock, size: overlaySize(dock, host, slot?.size) };
  }
  const neighbour = open.find((v) => v.dock === dock);
  if (neighbour) return { kind: "within", reference: neighbour.id };
  const size = sideSize(dock, chat, slot?.size);
  if (size !== undefined) return { kind: "side", dock, size };
  return { kind: "overlay", dock, size: overlaySize(dock, host, slot?.size) };
}

/**
 * 工作台变小了（窗口拉窄、换到小屏上恢复出大屏时存的版面）：哪几边放不下了、该收起来。
 * 先收右边，再收左边；下面单算高度。
 */
export function overflowDocks(size: Size, docks: ReadonlySet<Dock>): Dock[] {
  const out: Dock[] = [];
  let width = CHAT_MIN.width + (docks.has("left") ? VIEW_MIN.width : 0) + (docks.has("right") ? VIEW_MIN.width : 0);
  for (const dock of ["right", "left"] as const) {
    if (width <= size.width || !docks.has(dock)) continue;
    out.push(dock);
    width -= VIEW_MIN.width;
  }
  if (docks.has("bottom") && CHAT_MIN.height + VIEW_MIN.height > size.height) out.push("bottom");
  return out;
}

export interface AutoCollapseDecision {
  /** 本次放不下需要收起的停靠视图 id */
  toClose: string[];
  /** 窗口拉宽后重新放得下、应自动恢复的视图 id（仅限先前被自动收起且未被主人手动动过的） */
  toRestore: string[];
  /** 更新后的自动收起记忆集合 */
  nextCollapsed: string[];
}

/**
 * 窗口变窄自动收起、再拉宽自动恢复的纯决策（任务 F 第 15 条）：
 * - 变窄时按 overflowDocks 收起放不下的停靠视图，并记进 autoCollapsed；
 * - 变宽时按 left → right → bottom 顺序，把仍留在 autoCollapsed 里且现在放得下的视图恢复出来；
 * - 主人若在变窄期间手动开关了某视图或点了「回到只有对话」，调用方会把它从 autoCollapsed 移除，这里就不会再擅自弹回。
 */
export function reconcileAutoCollapse(
  container: Size,
  docked: readonly OpenView[],
  autoCollapsed: readonly string[],
  dockForKey: (key: string) => Dock | undefined,
): AutoCollapseDecision {
  const activeDocks = new Set<Dock>(docked.map((v) => v.dock));
  const over = overflowDocks(container, activeDocks);
  if (over.length > 0) {
    const overSet = new Set(over);
    const toClose = docked.filter((v) => overSet.has(v.dock)).map((v) => v.id);
    const nextCollapsed = [...autoCollapsed];
    for (const id of toClose) {
      if (!nextCollapsed.includes(id)) nextCollapsed.push(id);
    }
    return { toClose, toRestore: [], nextCollapsed };
  }

  if (autoCollapsed.length === 0) {
    return { toClose: [], toRestore: [], nextCollapsed: [] };
  }

  const simulated = new Set<Dock>(activeDocks);
  const toRestore: string[] = [];
  const remaining: string[] = [];
  // 恢复顺序与收起相反：左 → 右 → 下
  const order: readonly Dock[] = ["left", "right", "bottom"];
  const sorted = [...autoCollapsed].sort((a, b) => {
    const da = dockForKey(a);
    const db = dockForKey(b);
    return (da ? order.indexOf(da) : 99) - (db ? order.indexOf(db) : 99);
  });

  for (const id of sorted) {
    const dock = dockForKey(id);
    if (!dock) continue;
    const trial = new Set(simulated);
    trial.add(dock);
    const fitsWidth = dock === "bottom" || container.width >= OVERLAY_WIDTH;
    const fits = fitsWidth && overflowDocks(container, trial).length === 0;
    if (fits) {
      simulated.add(dock);
      toRestore.push(id);
    } else {
      remaining.push(id);
    }
  }
  return { toClose: [], toRestore, nextCollapsed: remaining };
}

/** 判断某条分隔缝控制哪一边的视图（用于双击复位默认大小与最小尺寸碰壁提示） */
export function sashDock(sash: Box, chat: Box, orientation: "horizontal" | "vertical"): Dock | undefined {
  if (orientation === "vertical") {
    // 水平分隔缝：在对话下沿附近即控制 bottom
    const sashY = sash.top + sash.height / 2;
    const chatBottom = chat.top + chat.height;
    return Math.abs(sashY - chatBottom) <= 16 || sashY >= chatBottom - GAP ? "bottom" : undefined;
  }
  const sashX = sash.left + sash.width / 2;
  if (Math.abs(sashX - chat.left) <= 16) return "left";
  if (Math.abs(sashX - (chat.left + chat.width)) <= 16) return "right";
  return undefined;
}

/**
 * 拖动分隔缝时判断是否已经顶到最小尺寸（视图保底 VIEW_MIN 或对话保底 CHAT_MIN）：
 * 指针继续往已顶死的边界方向超出 threshold 像素时返回 true。
 */
export function detectMinClamp(params: {
  dock: Dock;
  pointerPos: number;
  sashCenter: number;
  viewSize: number;
  chatSize: number;
  threshold?: number;
}): boolean {
  const { dock, pointerPos, sashCenter, viewSize, chatSize, threshold = 8 } = params;
  const minView = dock === "bottom" ? VIEW_MIN.height : VIEW_MIN.width;
  const minChat = dock === "bottom" ? CHAT_MIN.height : CHAT_MIN.width;
  const delta = pointerPos - sashCenter;
  const atViewMin = viewSize <= minView + 2;
  const atChatMin = chatSize <= minChat + 2;
  if (dock === "left") {
    // 往左拖压小左视图（delta < 0），往右拖压小对话（delta > 0）
    return (atViewMin && delta <= -threshold) || (atChatMin && delta >= threshold);
  }
  // right（往右压小右视图、往左压小对话）与 bottom（往下压小底视图、往上压小对话）符号一致
  return (atViewMin && delta >= threshold) || (atChatMin && delta <= -threshold);
}
