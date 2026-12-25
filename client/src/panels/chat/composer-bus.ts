import { type FileRef, readFileRef, refToken } from "../../../../server/src/contract/chat/attachments.ts";

/**
 * 插件页面往对话输入框里加的 @ 引用（adr-033 §8）：输入框挂上时按对话登记，
 * 插件转接拿到服务端认好的引用后交到这里。只在本窗口里走，不经推送。
 */

type Sink = (ref: FileRef) => void;
const sinks = new Map<string, Sink>();

/** 输入框登记自己；返回注销的函数（只注销自己那一份，同一对话后挂上的不受影响） */
export function onComposerRef(session: string, sink: Sink): () => void {
  sinks.set(session, sink);
  return () => {
    if (sinks.get(session) === sink) sinks.delete(session);
  };
}

/** 交给对话的输入框：data 是服务端的回答，当 unknown 查；没开着这个对话的输入框回 false */
export function deliverComposerRef(data: unknown): boolean {
  if (!data || typeof data !== "object") return false;
  const session = (data as Record<string, unknown>).session;
  if (typeof session !== "string") return false;
  const ref = readFileRef(data);
  const sink = sinks.get(session);
  if (!ref || !sink) return false;
  sink(ref);
  return true;
}

/** 插到光标处：前面不是空白先补空格，后面补一个空格（后面已有空白就不补）；回新文字和光标 */
export function insertRef(text: string, caret: number, path: string): { text: string; caret: number } {
  const pos = Math.max(0, Math.min(caret, text.length));
  const before = text.slice(0, pos);
  const after = text.slice(pos);
  const lead = before && !/\s$/.test(before) ? " " : "";
  const tail = /^\s/.test(after) ? "" : " ";
  const token = `${lead}${refToken(path)}${tail}`;
  return { text: before + token + after, caret: pos + token.length + (tail ? 0 : 1) };
}
