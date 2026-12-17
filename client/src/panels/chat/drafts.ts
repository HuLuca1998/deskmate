import { type Attachment, readAttachments } from "../../../../server/src/contract/chat/attachments.ts";

/**
 * 没发出去的草稿按对话存进 localStorage（找茬 C08：面板缓存只留 8 个，被挤掉或刷新后草稿悄悄没了）。
 * 读回来的是 unknown，逐项检查；最多留最近 50 个对话、每份最多 20000 字。
 * 已经传好的附件也记着（adr-031）：存的是服务那边的名字，刷新后还能取回来；坏的整组丢掉。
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
