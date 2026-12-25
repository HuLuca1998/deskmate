import { type Attachment, readAttachments } from "../../../../server/src/contract/chat/attachments.ts";

/**
 * 没发出去的草稿按对话存进 localStorage（找茬 C08：面板缓存只留 8 个，被挤掉或刷新后草稿悄悄没了）。
 * 读回来的是 unknown，逐项检查；最多留最近 50 个对话、每份最多 20000 字。
 * 已经传好的附件也记着（adr-033）：存的是服务那边的名字，刷新后还能取回来；坏的整组丢掉。
 */

const KEY = "deskmate.chat.drafts";
export const MAX_DRAFTS = 50;
export const MAX_DRAFT_CHARS = 20000;

export interface Draft {
  text: string;
  files?: Attachment[];
}
export type Drafts = Record<string, Draft & { at: number }>;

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
    const { text, at, files } = v as Record<string, unknown>;
    if (typeof text !== "string" || typeof at !== "number" || !Number.isFinite(at)) continue;
    const kept = files === undefined ? undefined : readAttachments(files);
    if (!text && !kept?.length) continue;
    out[id] = { text: text.slice(0, MAX_DRAFT_CHARS), at, ...(kept?.length ? { files: kept } : {}) };
  }
  return out;
}

/** 写一份（没字也没附件＝删掉），超过上限按时间淘汰最旧的 */
export function putDraft(drafts: Drafts, id: string, draft: Draft | string, now: number): Drafts {
  const { text, files = [] } = typeof draft === "string" ? { text: draft } : draft;
  const next: Drafts = { ...drafts };
  if (text.trim() || files.length)
    next[id] = { text: text.slice(0, MAX_DRAFT_CHARS), at: now, ...(files.length ? { files: [...files] } : {}) };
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

export function loadDraft(id: string): Draft {
  try {
    const d = parseDrafts(storage()?.getItem(KEY) ?? null)[id];
    return d ? { text: d.text, ...(d.files ? { files: d.files } : {}) } : { text: "" };
  } catch {
    return { text: "" };
  }
}

export function saveDraft(id: string, draft: Draft): void {
  try {
    const s = storage();
    if (!s) return;
    s.setItem(KEY, JSON.stringify(putDraft(parseDrafts(s.getItem(KEY)), id, draft, Date.now())));
  } catch {
    // 隐私模式或配额满了：草稿只留在内存里，不影响打字
  }
}

/**
 * 存草稿时把排着队还没发的话也算进去：字按顺序接在草稿前面，附件并在一起。
 * 队列只在面板的内存里：面板被挤出缓存、页面刷新，排着的几句连同附件就悄悄没了。
 * 存成草稿的话，回来时它们在输入框里，发不发由主人再定（不自己发出去：可能已经隔了很久）
 */
export function withQueued(draft: Draft, queue: readonly { text: string; files: readonly Attachment[] }[]): Draft {
  if (queue.length === 0) return draft;
  const words = [...queue.map((q) => q.text), draft.text].filter((t) => t.trim()).join("\n");
  const files = [...queue.flatMap((q) => q.files), ...(draft.files ?? [])];
  return { text: words, ...(files.length ? { files } : {}) };
}
