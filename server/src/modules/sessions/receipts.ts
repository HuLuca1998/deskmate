import type { ChatEvent } from "../../contract/chat/events.ts";

/**
 * 回执的撤回、恢复（adr-027 §9.4、adr-028 §5）：主人点了按钮，内核按网关记下的那次调用找到插件和回执编号，
 * 交给插件去做；做完记一条 receipt 事件，并在下一轮给 agent 附一句，免得它又写一遍。
 */

export interface ReceiptTarget {
  plugin: string;
  /** 插件自己的回执编号 */
  receipt: string;
  title: string;
  /** 现在的状态：没动过、撤回了、又恢复了 */
  state: "none" | "undone" | "redone";
}

export type ReceiptRunner = (
  plugin: string,
  action: "undo" | "redo",
  receipt: string,
) => Promise<{ isError?: boolean; content: unknown[] }>;

/** 在一个对话的事件里找网关那次调用的回执；不是插件的、没有回执、不许撤回的都回 undefined */
export function findReceipt(
  events: readonly ChatEvent[],
  call: string,
): ReceiptTarget | undefined {
  let plugin: string | undefined;
  let receipt: { id: string; title: string; undo: boolean } | undefined;
  let state: ReceiptTarget["state"] = "none";
  for (const e of events) {
    if (e.type === "mcp" && e.call.id === call) {
      if (e.call.plugin) plugin = e.call.plugin;
      if (e.call.view?.kind === "receipt") receipt = e.call.view.receipt;
    } else if (e.type === "receipt" && e.call === call) state = e.state;
  }
  return plugin && receipt?.undo
    ? { plugin, receipt: receipt.id, title: receipt.title, state }
    : undefined;
}

/** 插件交回的错误结果里拿一句原因 */
export function reasonOf(r: { content: unknown[] }): string {
  const first = r.content[0];
  const text =
    typeof first === "object" &&
    first !== null &&
    typeof (first as { text?: unknown }).text === "string"
      ? (first as { text: string }).text
      : "";
  return text.slice(0, 300) || "unknown";
}

/** 下一轮附给 agent 的那句（写给模型看，英文） */
export const receiptNote = (action: "undo" | "redo", title: string): string =>
  action === "undo"
    ? `[Deskmate] The owner undid your change "${title}". Do not redo it unless the owner asks.`
    : `[Deskmate] The owner restored your change "${title}" after undoing it.`;

/**
 * 还没告诉 agent 的撤回 / 恢复：最后一轮开始之后记下的那些 receipt 事件（每一轮开始时把之前的附给它）。
 * 从记录里推，不另记在内存里——以前记在内存，主人点了撤回、没接着说话就退出 app，
 * 下一句话 agent 不知道被撤回过，可能把同样的东西再写一遍
 */
export function receiptNotes(events: readonly ChatEvent[]): string[] {
  let from = events.length;
  while (from > 0 && events[from - 1]?.type !== "turnStart") from -= 1;
  return events.slice(from).flatMap((e) => {
    const target = e.type === "receipt" && findReceipt(events, e.call);
    if (!target || e.type !== "receipt") return [];
    return [receiptNote(e.state === "undone" ? "undo" : "redo", target.title)];
  });
}
