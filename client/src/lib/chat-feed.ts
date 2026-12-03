import type { ChatEvent, ToolKind } from "../../../server/src/contract/chat/events.ts";
import { type ChatItem, EMPTY_FOLD, type Folded, foldChat } from "../../../server/src/contract/chat/fold.ts";

/**
 * 对话面板的纯逻辑（docs/adr-017-对话与项目.md §4）：推送来的一批事件怎么接到缓存上、条目怎么分组画。
 * 有测试，不引 React。
 */

/**
 * 推送 sessions.event 的 from 是这批第一条的序号。接得上就接着叠；有重叠（整份读回和推送撞上了）跳过重的；
 * 中间缺了回 undefined，调用方整个重取。
 */
export function applyPush(prev: Folded, from: number, events: readonly ChatEvent[]): Folded | undefined {
  if (from > prev.count) return undefined;
  const fresh = events.slice(prev.count - from);
  return fresh.length === 0 ? prev : foldChat(fresh, prev);
}

export function foldAll(events: readonly ChatEvent[]): Folded {
  return foldChat(events, EMPTY_FOLD);
}

type ToolItem = Extract<ChatItem, { kind: "tool" }>;

/** 画的时候的一行：单独一条，或相邻的几次工具调用收成一组（「已运行 5 个命令」） */
export type ChatRow =
  | { kind: "item"; item: ChatItem }
  | { kind: "group"; key: string; tools: ToolItem[]; label: GroupLabel };

/** 组的标题按里面是什么挑：全是命令 → 命令；全是读、搜 → 查看；别的 → 工具 */
export type GroupLabel = "commands" | "reads" | "tools";

const READS: ToolKind[] = ["read", "search", "fetch"];

function labelOf(tools: ToolItem[]): GroupLabel {
  if (tools.every((t) => t.toolKind === "execute")) return "commands";
  if (tools.every((t) => READS.includes(t.toolKind))) return "reads";
  return "tools";
}

/**
 * 相邻的工具调用收成一组（至少 min 个才收）。改文件的（带 diff）和还没结束、等主人答的不收：
 * 主人要看得见正在发生和要拍板的事。
 */
export function groupRows(items: readonly ChatItem[], min = 2): ChatRow[] {
  const rows: ChatRow[] = [];
  let run: ToolItem[] = [];
  const flush = () => {
    if (run.length >= min) {
      rows.push({ kind: "group", key: `g-${run[0]?.key}`, tools: run, label: labelOf(run) });
    } else {
      for (const t of run) rows.push({ kind: "item", item: t });
    }
    run = [];
  };
  for (const item of items) {
    const groupable =
      item.kind === "tool" && item.diffs.length === 0 && (item.status === "completed" || item.status === "failed");
    if (groupable) {
      run.push(item);
      continue;
    }
    flush();
    rows.push({ kind: "item", item });
  }
  flush();
  return rows;
}

/** 用时的显示：秒、分秒；给「思考了 47 秒」「用时 1 分 5 秒」这类词条当参数 */
export function splitDuration(ms: number): { minutes: number; seconds: number } {
  const total = Math.max(0, Math.round(ms / 1000));
  return { minutes: Math.floor(total / 60), seconds: total % 60 };
}
