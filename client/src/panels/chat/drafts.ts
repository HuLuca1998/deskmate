/**
 * 没发出去的草稿按对话存进 localStorage（找茬 C08：面板缓存只留 8 个，被挤掉或刷新后草稿悄悄没了）。
 * 读回来的是 unknown，逐项检查；最多留最近 50 个对话、每份最多 20000 字。
 */

const KEY = "deskmate.chat.drafts";
export const MAX_DRAFTS = 50;
export const MAX_DRAFT_CHARS = 20000;

export type Drafts = Record<string, { text: string; at: number }>;

export function parseDrafts(raw: string | null): Drafts {
  if (!raw) return {};
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return {};
  const out: Drafts = {};
  for (const [id, v] of Object.entries(data as Record<string, unknown>)) {
    if (!id || id.length > 128 || !v || typeof v !== "object") continue;
    const { text, at } = v as Record<string, unknown>;
    if (typeof text !== "string" || !text || typeof at !== "number" || !Number.isFinite(at)) continue;
    out[id] = { text: text.slice(0, MAX_DRAFT_CHARS), at };
  }
  return out;
}

/** 写一份（空字符串＝删掉），超过上限按时间淘汰最旧的 */
export function putDraft(drafts: Drafts, id: string, text: string, now: number): Drafts {
  const next: Drafts = { ...drafts };
  if (text.trim()) next[id] = { text: text.slice(0, MAX_DRAFT_CHARS), at: now };
  else delete next[id];
  const ids = Object.keys(next);
  if (ids.length <= MAX_DRAFTS) return next;
  ids.sort((a, b) => (next[b]?.at ?? 0) - (next[a]?.at ?? 0));
  for (const old of ids.slice(MAX_DRAFTS)) delete next[old];
  return next;
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
const storage = () => (globalThis as { localStorage?: StorageLike }).localStorage;

export function loadDraft(id: string): string {
  try {
    return parseDrafts(storage()?.getItem(KEY) ?? null)[id]?.text ?? "";
  } catch {
    return "";
  }
}

export function saveDraft(id: string, text: string): void {
  try {
    const s = storage();
    if (!s) return;
    s.setItem(KEY, JSON.stringify(putDraft(parseDrafts(s.getItem(KEY)), id, text, Date.now())));
  } catch {
    // 隐私模式或配额满了：草稿只留在内存里，不影响打字
  }
}
