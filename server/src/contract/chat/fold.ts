import {
  type AskAnswer,
  type AskContent,
  type AskState,
  type ChatEvent,
  keepTail,
  LIMITS,
  type PlanEntry,
  type ToolDiff,
  type ToolKind,
  type ToolPatch,
  type ToolStatus,
} from "./events.ts";

/**
 * 把对话事件叠成界面上的一条条（adr-017 §4）。纯函数，server 和界面共用：
 * - 连着的正文、思考小块拼成一段；思考被别的事打断就算结束，记下起止时间（「思考了 47 秒」）。
 * - 同一个工具调用的多次更新并成一张卡，位置留在第一次出现的地方。
 * - 一轮里的计划清单只有一张，后来的整个换掉前面的（ACP 每次发全量）。
 * - 提问卡片带着状态，答了、失效了在原地改。
 * 能接着上一次的结果叠（prev），没变的条目原样复用，界面按引用比较就知道哪条要重画。
 */

export type ChatItem =
  | { kind: "user"; key: string; text: string; t: number }
  | { kind: "text"; key: string; text: string; t: number }
  | {
      kind: "thought";
      key: string;
      text: string;
      start: number;
      /** 没有 = 还在想 */
      end?: number;
    }
  | {
      kind: "tool";
      key: string;
      id: string;
      title: string;
      toolKind: ToolKind;
      status: ToolStatus;
      input?: string;
      output: string;
      exit?: number;
      paths: string[];
      diffs: ToolDiff[];
      start: number;
      end?: number;
    }
  | { kind: "plan"; key: string; entries: PlanEntry[]; t: number }
  | {
      kind: "ask";
      key: string;
      id: string;
      ask: AskContent;
      state: AskState;
      answer?: AskAnswer;
      t: number;
    }
  /** 一轮结束：停止原因和用时 */
  | { kind: "turn"; key: string; stop: string; start: number; end: number }
  | {
      kind: "error";
      key: string;
      errorKey: string;
      detail?: string;
      t: number;
    };

export interface Folded {
  items: ChatItem[];
  /** 已经叠进来的事件条数：推送带着 from，对得上才接着叠 */
  count: number;
  /** 一轮正在跑：从 turnStart 到 turnEnd */
  running: boolean;
  turnStart?: number;
  /** 工具调用 id、提问 id → 条目下标 */
  index: Record<string, number>;
  /** 这一轮的计划清单在哪一条 */
  plan?: number;
}

export const EMPTY_FOLD: Folded = {
  items: [],
  count: 0,
  running: false,
  index: {},
};

function applyTool(
  item: Extract<ChatItem, { kind: "tool" }>,
  p: ToolPatch,
  t: number,
): Extract<ChatItem, { kind: "tool" }> {
  const next = { ...item };
  if (p.title !== undefined) next.title = p.title;
  if (p.kind) next.toolKind = p.kind;
  if (p.status) {
    next.status = p.status;
    if (
      (p.status === "completed" || p.status === "failed") &&
      next.end === undefined
    )
      next.end = t;
  }
  if (p.input !== undefined) next.input = p.input;
  if (p.output !== undefined) next.output = p.output;
  if (p.append) next.output = keepTail(next.output + p.append, LIMITS.output);
  if (p.exit !== undefined) next.exit = p.exit;
  if (p.paths) next.paths = p.paths;
  if (p.diffs) next.diffs = p.diffs;
  return next;
}

/** events 是 prev 之后新来的那些；prev 不给就从头叠 */
export function foldChat(
  events: readonly ChatEvent[],
  prev: Folded = EMPTY_FOLD,
): Folded {
  const items = prev.items.slice();
  const index = { ...prev.index };
  let { running, turnStart, plan } = prev;
  let keySeq = prev.count;

  const last = () => items[items.length - 1];
  const push = (item: ChatItem) => {
    items.push(item);
  };
  /** 别的事来了：还开着的思考就此结束 */
  const closeThought = (t: number) => {
    const l = last();
    if (l?.kind === "thought" && l.end === undefined)
      items[items.length - 1] = { ...l, end: t };
  };

  for (const e of events) {
    keySeq += 1;
    const key = `e${keySeq}`;
    if (e.type !== "thought") closeThought(e.t);
    switch (e.type) {
      case "user":
        push({ kind: "user", key, text: e.text, t: e.t });
        break;
      case "text": {
        const l = last();
        if (l?.kind === "text")
          items[items.length - 1] = {
            ...l,
            text: keepTail(l.text + e.text, LIMITS.text),
          };
        else push({ kind: "text", key, text: e.text, t: e.t });
        break;
      }
      case "thought": {
        const l = last();
        if (l?.kind === "thought" && l.end === undefined)
          items[items.length - 1] = {
            ...l,
            text: keepTail(l.text + e.text, LIMITS.text),
          };
        else push({ kind: "thought", key, text: e.text, start: e.t });
        break;
      }
      case "tool": {
        const at = index[`tool:${e.tool.id}`];
        const old = at === undefined ? undefined : items[at];
        if (old?.kind === "tool" && at !== undefined) {
          items[at] = applyTool(old, e.tool, e.t);
        } else {
          index[`tool:${e.tool.id}`] = items.length;
          push(
            applyTool(
              {
                kind: "tool",
                key,
                id: e.tool.id,
                title: "",
                toolKind: "other",
                status: "pending",
                output: "",
                paths: [],
                diffs: [],
                start: e.t,
              },
              e.tool,
              e.t,
            ),
          );
        }
        break;
      }
      case "plan": {
        const old = plan === undefined ? undefined : items[plan];
        if (old?.kind === "plan" && plan !== undefined)
          items[plan] = { ...old, entries: e.entries, t: e.t };
        else {
          plan = items.length;
          push({ kind: "plan", key, entries: e.entries, t: e.t });
        }
        break;
      }
      case "ask":
        index[`ask:${e.id}`] = items.length;
        push({
          kind: "ask",
          key,
          id: e.id,
          ask: e.ask,
          state: "pending",
          t: e.t,
        });
        break;
      case "answer": {
        const at = index[`ask:${e.id}`];
        const old = at === undefined ? undefined : items[at];
        if (old?.kind === "ask" && at !== undefined) {
          const next = { ...old, state: e.state };
          if (e.answer) next.answer = e.answer;
          items[at] = next;
        }
        break;
      }
      case "turnStart":
        running = true;
        turnStart = e.t;
        plan = undefined;
        break;
      case "turnEnd":
        push({
          kind: "turn",
          key,
          stop: e.stop,
          start: turnStart ?? e.t,
          end: e.t,
        });
        running = false;
        turnStart = undefined;
        break;
      case "error":
        push(
          e.detail === undefined
            ? { kind: "error", key, errorKey: e.key, t: e.t }
            : { kind: "error", key, errorKey: e.key, detail: e.detail, t: e.t },
        );
        break;
    }
  }
  const out: Folded = {
    items,
    count: prev.count + events.length,
    running,
    index,
  };
  if (turnStart !== undefined) out.turnStart = turnStart;
  if (plan !== undefined) out.plan = plan;
  return out;
}

/** 还在等主人答的提问 */
export function pendingAsks(
  folded: Folded,
): Extract<ChatItem, { kind: "ask" }>[] {
  return folded.items.filter(
    (i): i is Extract<ChatItem, { kind: "ask" }> =>
      i.kind === "ask" && i.state === "pending",
  );
}
