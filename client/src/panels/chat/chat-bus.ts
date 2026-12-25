import type { Folded } from "../../../../server/src/contract/chat/fold.ts";

/**
 * 插件视图请对话面板做的两件事（插件接口 3.2，adr-037 §7）：滚到一处、往输入框里放一段话。
 * 对话面板挂上时按对话登记，插件转接拿到服务端查过的参数后交到这里。只在本窗口里走。
 */

export interface ChatSink {
  /** 回找没找到那一处 */
  reveal(at: { t: number; id?: string }): boolean;
  draft(text: string): void;
}
const sinks = new Map<string, ChatSink>();

export function onChatAction(session: string, sink: ChatSink): () => void {
  sinks.set(session, sink);
  return () => {
    if (sinks.get(session) === sink) sinks.delete(session);
  };
}

/** data 是服务端的回答，当 unknown 查；没开着这个对话、没找到那一处回 false */
export function deliverChatAction(method: "chat.reveal" | "chat.draft", data: unknown): boolean {
  if (!data || typeof data !== "object") return false;
  const { session, t, id, text } = data as Record<string, unknown>;
  const sink = typeof session === "string" ? sinks.get(session) : undefined;
  if (!sink) return false;
  if (method === "chat.draft") {
    if (typeof text !== "string" || !text) return false;
    sink.draft(text);
    return true;
  }
  if (typeof t !== "number") return false;
  return sink.reveal({ t, ...(typeof id === "string" ? { id } : {}) });
}

/** 那一处是第几条：先按工具、提问的 id 认，认不得就找那时候最近的一条；都没有是 -1 */
export function revealIndex(folded: Pick<Folded, "items" | "index">, at: { t: number; id?: string }): number {
  const hit = folded.index.get(`tool:${at.id}`) ?? folded.index.get(`ask:${at.id}`);
  if (hit !== undefined) return hit;
  let found = -1;
  for (const [i, item] of folded.items.entries()) {
    const t =
      item.kind === "user" || item.kind === "notice"
        ? item.t
        : item.kind === "thought"
          ? item.start
          : item.kind === "tools"
            ? item.tools[0]?.start
            : undefined;
    if (t === undefined) continue;
    if (t > at.t) break;
    found = i;
  }
  return found;
}
