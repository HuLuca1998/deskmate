import { canPlace, type ModuleSpec, type Placed, pack } from "./grid";

/** 模块长什么样——决定它在岛上和编辑器里怎么画 */
export type Shape = "button" | "pill" | "status" | "card";

/** 模块库里的一项 */
export interface CatalogEntry extends ModuleSpec {
  label: string;
  shape: Shape;
  /** 图标名，对应 renderer/icons.ts 里的一个 */
  icon: string;
  /** 按钮画成「开着」的样子 */
  on?: boolean;
  /** 图标旁边的数字 */
  badge?: string;
  title?: string;
  meta?: string;
}

/**
 * 测试用的模块库。内容都是占位——具体做哪些模块还没定，
 * 正式实现里这张表由各个插件提供，内核不认识其中任何一项。
 */
export const CATALOG: CatalogEntry[] = [
  { kind: "dnd", label: "勿扰", shape: "button", icon: "moon", w: 1, h: 1 },
  {
    kind: "assistant",
    label: "助理",
    shape: "button",
    icon: "spark",
    on: true,
    w: 1,
    h: 1,
  },
  { kind: "notify", label: "通知", shape: "button", icon: "bell", w: 1, h: 1 },
  {
    kind: "calendar",
    label: "日历",
    shape: "button",
    icon: "calendar",
    w: 1,
    h: 1,
  },
  {
    kind: "readonly",
    label: "只看不动",
    shape: "button",
    icon: "eye",
    w: 1,
    h: 1,
  },
  {
    kind: "pr",
    label: "等我审的 PR",
    shape: "pill",
    icon: "pr",
    badge: "2",
    w: 2,
    h: 1,
  },
  {
    kind: "mail",
    label: "未读邮件",
    shape: "pill",
    icon: "mail",
    badge: "5",
    w: 2,
    h: 1,
  },
  {
    kind: "status",
    label: "agent 进度",
    shape: "status",
    icon: "spark",
    title: "agent 正在改登录页文案",
    w: 4,
    h: 1,
  },
  {
    kind: "todo",
    label: "等你点头",
    shape: "card",
    icon: "check",
    title: "回复供应商邮件的草稿",
    meta: "助理 · 等你点头 · 占位内容",
    w: 4,
    h: 2,
  },
];

export function findEntry(kind: string): CatalogEntry | undefined {
  return CATALOG.find((entry) => entry.kind === kind);
}

/** 第一次打开时的默认布局：按这个顺序往网格里放，放不下的跳过 */
export function sampleLayout(cols: number, rows: number): Placed[] {
  const order = ["pr", "dnd", "assistant", "todo", "status", "mail", "notify"];
  const wanted = order
    .map(findEntry)
    .filter((entry): entry is CatalogEntry => entry !== undefined);
  return pack(cols, rows, wanted);
}

/**
 * 检查一份从外面来的布局（存盘文件、页面发来的），只留下站得住的模块：
 * 种类在模块库里、大小和库里一致、不出界、不和前面的重叠、编号不重复。
 */
export function validateLayout(
  value: unknown,
  cols: number,
  rows: number,
): Placed[] {
  if (!Array.isArray(value)) return [];
  const valid: Placed[] = [];
  const ids = new Set<string>();
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const { id, kind, x, y } = item as Record<string, unknown>;
    if (typeof id !== "string" || id === "" || ids.has(id)) continue;
    if (typeof kind !== "string" || typeof x !== "number") continue;
    if (typeof y !== "number") continue;
    const entry = findEntry(kind);
    if (!entry || !canPlace(valid, entry, x, y, cols, rows)) continue;
    ids.add(id);
    valid.push({ id, kind, w: entry.w, h: entry.h, x, y });
  }
  return valid;
}
