import type { SessionMeta, SessionStatus } from "../../../../server/src/contract/chat/views.ts";

/** 侧栏「项目」区块的纯逻辑（不引 React，有测试）：按项目分对话、折叠状态的存取、状态标记 */

/** 对话按项目分好（清单本身已按最近动过排好，组内保持这个顺序）；归档的不列，在「对话」页的「已归档」里 */
export function byProject(sessions: readonly SessionMeta[] | undefined): Map<string, SessionMeta[]> {
  const map = new Map<string, SessionMeta[]>();
  for (const s of sessions ?? []) {
    if (s.archivedAt !== undefined) continue;
    const list = map.get(s.projectId);
    if (list) list.push(s);
    else map.set(s.projectId, [s]);
  }
  return map;
}

/** 缩进最多几层：派遣最多 3 层（adr-026 §3.1），再深的按最深一层画，侧栏不至于挤没 */
const MAX_DEPTH = 3;

interface NestedSession {
  session: SessionMeta;
  depth: number;
}

/**
 * 一个项目里的对话排成树（product.md 第 145 条）：子代理的对话紧跟在派它的那个对话下面、缩进一层，
 * 同一个上级下的按派出先后排。最外层按整棵树里最近一次动静排——下级在忙，主对话也往上浮。
 * 上级不在这一组里（归档了、在别的项目）的当最外层；数据坏了互为上级的也不丢，补在最后。
 */
export function nested(list: readonly SessionMeta[]): NestedSession[] {
  const ids = new Set(list.map((s) => s.id));
  const kids = new Map<string, SessionMeta[]>();
  const roots: SessionMeta[] = [];
  for (const s of list) {
    if (s.parent !== undefined && s.parent !== s.id && ids.has(s.parent)) {
      const k = kids.get(s.parent);
      if (k) k.push(s);
      else kids.set(s.parent, [s]);
    } else roots.push(s);
  }
  for (const k of kids.values()) k.sort((a, b) => a.createdAt - b.createdAt);
  const latest = new Map<string, number>();
  const latestOf = (s: SessionMeta, path: ReadonlySet<string>): number => {
    const hit = latest.get(s.id);
    if (hit !== undefined) return hit;
    let max = s.updatedAt;
    for (const c of kids.get(s.id) ?? [])
      if (!path.has(c.id)) max = Math.max(max, latestOf(c, new Set(path).add(c.id)));
    latest.set(s.id, max);
    return max;
  };
  const ordered = roots
    .map((s, i) => ({ s, i, at: latestOf(s, new Set([s.id])) }))
    .sort((a, b) => b.at - a.at || a.i - b.i)
    .map((x) => x.s);
  const out: NestedSession[] = [];
  const seen = new Set<string>();
  const walk = (s: SessionMeta, depth: number) => {
    if (seen.has(s.id)) return;
    seen.add(s.id);
    out.push({ session: s, depth: Math.min(depth, MAX_DEPTH) });
    for (const c of kids.get(s.id) ?? []) walk(c, depth + 1);
  };
  for (const s of ordered) walk(s, 0);
  for (const s of list) walk(s, 0);
  return out;
}

/**
 * 新建对话前，先找同一项目、同一家 agent 里还没说过话的那个（标题空、没在跑也没在等、不是子代理、没归档）：
 * 有就直接打开它，不再叠一行「新对话」（找茬 C19）。标题在发第一句时才有，所以空标题就是没说过话；
 * 用量不算数：agent 一起来就会报一次上下文用量
 */
export function reusableEmpty(
  sessions: readonly SessionMeta[] | undefined,
  projectId: string,
  agent: SessionMeta["agent"],
): SessionMeta | undefined {
  return sessions?.find(
    (s) =>
      s.projectId === projectId &&
      s.agent === agent &&
      s.title.trim() === "" &&
      s.status !== "running" &&
      s.status !== "waiting" &&
      s.status !== "error" &&
      s.archivedAt === undefined &&
      s.parent === undefined &&
      s.role === undefined,
  );
}

/**
 * 对话行前面的小标记：有卡片在等 > 在跑（含正在起进程）> 出错；别的不标。
 * forLead：正替上级干活的下级（有上级、活还没交），它的卡是交给上级 agent 答的（adr-026 §3.5），
 * 不是等主人——标成「在跑」，不亮那颗叫主人来点头的点
 */
export type Badge = "waiting" | "running" | "error";
/** 这个对话正替上级 agent 干活：它要的权限、提的问题由上级答 */
export const worksForLead = (s: { parent?: string | undefined; job?: string | undefined }): boolean =>
  s.parent !== undefined && s.job === "working";

/**
 * 主人眼里的状态：替上级干活的下级「在等」的是上级 agent，对主人来说它就是在跑。
 * 标题上的点、侧栏「项目」上的点这些「有东西等你点头」的提示都按这个算
 */
export const ownerStatus = (s: {
  status: SessionStatus;
  parent?: string | undefined;
  job?: string | undefined;
}): SessionStatus => (s.status === "waiting" && worksForLead(s) ? "running" : s.status);

export const badgeOf = (status: SessionStatus, forLead = false): Badge | undefined =>
  status === "waiting" && !forLead
    ? "waiting"
    : status === "running" || status === "starting" || status === "waiting"
      ? "running"
      : status === "error"
        ? "error"
        : undefined;

/** 折起或展开一个项目（collapse 不给就是切换）；没变就回原来那个 */
export function toggled(set: ReadonlySet<string>, id: string, collapse = !set.has(id)): ReadonlySet<string> {
  if (set.has(id) === collapse) return set;
  const next = new Set(set);
  if (collapse) next.add(id);
  else next.delete(id);
  return next;
}

// ---- 折起来的项目存在本地存储：读回来的当 unknown 逐项检查（硬规矩 4） ----

const KEY = "deskmate.sidebar.collapsedProjects.v1";
const MAX = 500;

export function parseCollapsed(raw: string | null): Set<string> {
  const out = new Set<string>();
  try {
    const parsed: unknown = JSON.parse(raw ?? "[]");
    if (Array.isArray(parsed))
      for (const id of parsed) if (typeof id === "string" && id && id.length <= 120 && out.size < MAX) out.add(id);
  } catch {
    // 坏数据当没折过
  }
  return out;
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
const storage = () => (globalThis as { localStorage?: StorageLike }).localStorage;

export function loadCollapsed(): Set<string> {
  try {
    return parseCollapsed(storage()?.getItem(KEY) ?? null);
  } catch {
    return new Set();
  }
}

export function saveCollapsed(ids: ReadonlySet<string>): void {
  try {
    storage()?.setItem(KEY, JSON.stringify([...ids].slice(0, MAX)));
  } catch {
    // 隐私模式或配额满了不影响使用
  }
}
