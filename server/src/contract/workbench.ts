/**
 * 会话工作台的约定（docs/adr-023-会话工作台.md）：一个对话一套版面，对话在中间，
 * 插件声明的工具视图停靠在左、右、下。这里不出现任何插件的名字；只放纯函数，界面和主进程共用。
 */

import type { OpenTarget } from "./open.ts";
import { readLabel } from "./plugins/settings-fields.ts";

export type Dock = "left" | "right" | "bottom";
export const DOCKS: readonly Dock[] = ["left", "right", "bottom"];

/** 清单 contributes.views 的一项（插件接口 1.9） */
export interface ViewEntry {
  id: string;
  title: string;
  icon: string;
  /** ui 目录下的页面 */
  page: string;
  /** 默认停靠在对话的哪一边；主人挪过以主人的为准 */
  dock: Dock;
}

export const MAX_VIEWS = 8;
const ITEM_ID = /^[a-z][a-z0-9-]{0,31}$/;
const ICON = /^[a-z][a-z0-9-]{0,31}$/;
const PAGE =
  /^(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9_][A-Za-z0-9_./-]{0,159}\.html$/;
const SESSION = /^[a-zA-Z0-9_-]{1,64}$/;

/** 清单来自外人的仓库：逐项查（硬规矩 4）。id 由调用方的 readList 先查过 */
export function readView(r: Record<string, unknown>): ViewEntry | undefined {
  const title = readLabel(r.title, 24);
  const page =
    typeof r.page === "string" && PAGE.test(r.page) ? r.page : undefined;
  const dock = DOCKS.find((d) => d === r.dock);
  if (typeof r.id !== "string" || !ITEM_ID.test(r.id)) return undefined;
  if (!title || !page || !dock) return undefined;
  const icon =
    typeof r.icon === "string" && ICON.test(r.icon) ? r.icon : "puzzle";
  return { id: r.id, title, icon, page, dock };
}

/** 工作台里一个视图的名字：只在对话自己的版面里用。宿主自带的视图用 host/<名字> */
export const viewKey = (plugin: string, view: string) => `${plugin}/${view}`;
const VIEW_KEY = /^[a-z][a-z0-9-]{1,31}\/[a-z][a-z0-9-]{0,31}$/;
export const isViewKey = (key: string) => VIEW_KEY.test(key);

/** 对话在自己版面里的面板名 */
export const WORKBENCH_CHAT = "chat";

/** 视图页面的地址：页面一出生就知道自己属于哪个对话、哪个项目，不用自己选 */
export function viewUrl(
  base: string,
  ctx: { view: string; session: string; project: string },
): string {
  const q = new URLSearchParams(ctx).toString();
  return `${base}${base.includes("?") ? "&" : "?"}${q}`;
}

/** 页面这一头读回来（发给插件的 sdk 用同样的规则，各写一份：sdk 只许引 sdk 模块） */
export function readViewContext(
  search: string,
): { id: string; session: string; project: string } | undefined {
  const q = new URLSearchParams(search);
  const id = q.get("view");
  const session = q.get("session");
  const project = q.get("project");
  if (!id || !ITEM_ID.test(id) || !session || !SESSION.test(session))
    return undefined;
  if (!project || project.length > 128) return undefined;
  return { id, session, project };
}

export interface WorkbenchSlot {
  dock: Dock;
  /** 宽（左、右）或高（下），像素 */
  size: number;
}

export interface WorkbenchState {
  v: 1;
  /** 对话自己那个 dockview 的 toJSON；只有对话时不存 */
  layout?: Record<string, unknown>;
  /** 每个视图上次停在哪：关掉时记，重开回原处 */
  slots: Record<string, WorkbenchSlot>;
}

export const EMPTY_WORKBENCH: WorkbenchState = { v: 1, slots: {} };
export const WORKBENCH_MAX_BYTES = 64 * 1024;
const MAX_SLOTS = 32;
const SIZE = { min: 120, max: 4000 };

const record = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined;

function readSlot(raw: unknown): WorkbenchSlot | undefined {
  const r = record(raw);
  const dock = DOCKS.find((d) => d === r?.dock);
  const size = r?.size;
  if (!dock || typeof size !== "number" || !Number.isFinite(size))
    return undefined;
  return {
    dock,
    size: Math.round(Math.min(SIZE.max, Math.max(SIZE.min, size))),
  };
}

function readLayout(
  raw: unknown,
  known: readonly string[] | undefined,
): Record<string, unknown> | undefined {
  const r = record(raw);
  const panels = record(r?.panels);
  if (!r || !record(r.grid) || !panels) return undefined;
  const ids = Object.keys(panels);
  // 对话必须在；只有对话的版面不用存
  if (!ids.includes(WORKBENCH_CHAT) || ids.length < 2) return undefined;
  const ok = (id: string) =>
    id === WORKBENCH_CHAT || (isViewKey(id) && (!known || known.includes(id)));
  if (!ids.every(ok)) return undefined;
  try {
    if (JSON.stringify(r).length > WORKBENCH_MAX_BYTES) return undefined;
  } catch {
    return undefined;
  }
  return r;
}

/**
 * 存下来的版面读回来（存盘、接口两头都用）。坏的不整份扔：版面读不了就从「只有对话」开始，
 * 记过的位置还留着。known 是现在有的视图名：给了就把已经没有的视图所在的版面丢掉。
 */
export function readWorkbenchState(
  raw: unknown,
  known?: readonly string[],
): WorkbenchState {
  const r = record(raw);
  if (!r || r.v !== 1) return EMPTY_WORKBENCH;
  const slots: Record<string, WorkbenchSlot> = {};
  for (const [key, value] of Object.entries(record(r.slots) ?? {})) {
    if (Object.keys(slots).length >= MAX_SLOTS) break;
    const slot = isViewKey(key) ? readSlot(value) : undefined;
    if (slot) slots[key] = slot;
  }
  const layout = readLayout(r.layout, known);
  return { v: 1, slots, ...(layout ? { layout } : {}) };
}

export const readSessionId = (raw: unknown): string | undefined =>
  typeof raw === "string" && SESSION.test(raw) ? raw : undefined;

interface ViewOpenerManifest {
  id: string;
  views?: readonly ViewEntry[];
  opens?: readonly { kind: string; exts?: string[]; view?: string }[];
}

/**
 * 在对话的工作台里谁来处理这个目标：按插件列表的顺序，第一个给这种目标声明了 view 的。
 * 没声明 view 的 opens 不算——那些照老办法走菜单面板（adr-022 §5）。
 */
export function pickViewOpener(
  plugins: readonly ViewOpenerManifest[],
  target: OpenTarget,
): { plugin: string; view: string } | undefined {
  const path = "path" in target ? target.path.toLowerCase() : undefined;
  for (const p of plugins) {
    for (const o of p.opens ?? []) {
      const view = o.view;
      // 没写 view 的声明不归工作台管
      if (o.kind !== target.kind || view === undefined) continue;
      if (o.exts?.length && !(path && o.exts.some((e) => path.endsWith(e))))
        continue;
      if (p.views?.some((v) => v.id === view)) return { plugin: p.id, view };
    }
  }
  return undefined;
}
