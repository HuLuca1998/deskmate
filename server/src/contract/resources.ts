/**
 * 项目资源（adr-032 §4、product.md 第 148 条）：插件报自己有哪些资源（服务器、数据库这类），
 * 主人在项目设置里勾某个项目能用哪些。内核只当一张通用清单，不认识资源是什么。
 * 界面、服务端共用：类型和收的一端的检查。
 */

export interface ResourceItem {
  /** 插件内唯一 */
  id: string;
  /** 插件自己定的种类，只用来分组和挑图标，如 server / mysql / redis */
  kind: string;
  name: string;
  /** 一句话说明，界面上灰字显示 */
  note?: string;
}

/** 一个插件在某个项目里：有哪些、勾了哪些 */
export interface ProjectResourceGroup {
  plugin: string;
  pluginName: string;
  items: ResourceItem[];
  selected: string[];
}

export const RESOURCE_LIMITS = {
  items: 200,
  id: 64,
  kind: 24,
  name: 80,
  note: 200,
};

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const KIND = /^[a-z][a-z0-9-]{0,23}$/;

function record(v: unknown): Record<string, unknown> | undefined {
  return typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined;
}

const text = (v: unknown, max: number): string | undefined =>
  typeof v === "string" && v.trim() && v.length <= max ? v.trim() : undefined;

export function readResourceItem(raw: unknown): ResourceItem | undefined {
  const r = record(raw);
  const id = typeof r?.id === "string" && ID.test(r.id) ? r.id : undefined;
  const kind =
    typeof r?.kind === "string" && KIND.test(r.kind) ? r.kind : undefined;
  const name = text(r?.name, RESOURCE_LIMITS.name);
  if (!r || !id || !kind || !name) return undefined;
  const note = text(r.note, RESOURCE_LIMITS.note);
  return { id, kind, name, ...(note ? { note } : {}) };
}

/** 一整张清单：坏的条目丢掉，重复的 id 留第一个；不是数组回 undefined */
export function readResourceItems(raw: unknown): ResourceItem[] | undefined {
  if (!Array.isArray(raw) || raw.length > RESOURCE_LIMITS.items)
    return undefined;
  const seen = new Set<string>();
  const out: ResourceItem[] = [];
  for (const one of raw) {
    const item = readResourceItem(one);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

/** 勾选的 id：只留字符串、去重 */
export function readResourceIds(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw) || raw.length > RESOURCE_LIMITS.items)
    return undefined;
  return [
    ...new Set(
      raw.filter((v): v is string => typeof v === "string" && ID.test(v)),
    ),
  ];
}

export function readResourceGroups(raw: unknown): ProjectResourceGroup[] {
  if (!Array.isArray(raw)) return [];
  const out: ProjectResourceGroup[] = [];
  for (const one of raw) {
    const r = record(one);
    const plugin = text(r?.plugin, 64);
    const pluginName = text(r?.pluginName, 80);
    const items = readResourceItems(r?.items);
    const selected = readResourceIds(r?.selected);
    if (!plugin || !pluginName || !items || !selected) continue;
    out.push({ plugin, pluginName, items, selected });
  }
  return out;
}
