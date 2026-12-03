/**
 * 侧栏项目折叠状态的本地存取：本地存储读回来的数据当 unknown 逐项检查（硬规矩 4）。
 */

const STORAGE_KEY = "deskmate.sidebar.collapsedProjects.v1";
const MAX_ITEMS = 500;
const MAX_ID_LEN = 120;

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function browserStorage(): StorageLike | undefined {
  return (globalThis as { localStorage?: StorageLike }).localStorage;
}

export function parseCollapsedProjects(raw: string | null): Set<string> {
  if (!raw) return new Set();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    const out = new Set<string>();
    for (const item of parsed) {
      if (out.size >= MAX_ITEMS) break;
      if (typeof item === "string" && item.length > 0 && item.length <= MAX_ID_LEN) out.add(item);
    }
    return out;
  } catch {
    return new Set();
  }
}

export function loadCollapsedProjects(): Set<string> {
  try {
    return parseCollapsedProjects(browserStorage()?.getItem(STORAGE_KEY) ?? null);
  } catch {
    return new Set();
  }
}

export function saveCollapsedProjects(ids: ReadonlySet<string>): void {
  try {
    browserStorage()?.setItem(STORAGE_KEY, JSON.stringify([...ids].slice(0, MAX_ITEMS)));
  } catch {
    // 隐私模式或配额满了不影响使用
  }
}
