import type { SessionMeta, SessionStatus } from "../../../../server/src/contract/chat/views.ts";

/** 侧栏「项目」区块的纯逻辑（不引 React，有测试）：按项目分对话、折叠状态的存取、状态标记、浮层位置 */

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

/** 对话行前面的小标记：有卡片在等 > 在跑（含正在起进程）> 出错；别的不标 */
export type Badge = "waiting" | "running" | "error";
export const badgeOf = (status: SessionStatus): Badge | undefined =>
  status === "waiting"
    ? "waiting"
    : status === "running" || status === "starting"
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

/** 仅图标档的浮层：贴着按钮右边，底下放不下就往上挪，顶上至少留 12px */
export function popoverAt(rect: { top: number; right: number }, viewport: number, height: number) {
  return { top: Math.min(rect.top, Math.max(12, viewport - height)), left: rect.right + 8 };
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
