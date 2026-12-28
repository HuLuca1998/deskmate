import type { Attachment, FileRef } from "./attachments.ts";
import { appendBlocks, type Blocks, newBlocks } from "./blocks.ts";
import {
  type AskAnswer,
  type AskContent,
  type AskState,
  type ChatEvent,
  type ContextSource,
  keepTail,
  LIMITS,
  type PlanEntry,
  type ReceiptState,
  type ToolDiff,
  type ToolKind,
  type ToolPatch,
  type ToolStatus,
} from "./events.ts";
import { GATEWAY_SERVER, type McpCall, type McpResult } from "./tool-views.ts";

export { GATEWAY_SERVER };

/**
 * 把对话事件叠成界面上的一条条（adr-017 §4）。纯函数，server 和界面共用：
 * - 连着的正文、思考小块拼成一段；思考被别的事打断就算结束，记下起止（「思考了 47 秒」）。
 * - 连着的工具调用从第一次出现起就收在同一条 tools 里，跑没跑完都不挪位置：界面不会因为一条跑完了被收进组而跳。
 * - 一轮的计划清单只有一张，后来的整个换掉前面的（ACP 每次发全量）。
 * - 提问带着状态，答了、失效了在原地改。一轮正常结束不占一条，停了、出错了才有。
 * 接着上一次的结果叠（prev），没变的条目原样复用，界面按引用比较就知道哪条要重画。
 */

export interface ToolItem {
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
  /** agent 报的是 MCP 调用（adr-028 §6） */
  mcp?: { server: string; tool: string; args?: string };
  /** agent 报来的 MCP 结果 */
  result?: McpResult;
  /** 网关记的同一次调用（adr-028 §5）：配上了才有；网关先到、agent 的卡没来时，这一条只有它 */
  call?: McpCall;
  /** 网关先开了这条，后来配上的 agent 那张卡的 id */
  alias?: string;
  /** 回执被撤回 / 恢复过（adr-027 §9.4） */
  receipt?: ReceiptState;
}

export type ChatItem = { key: string } & (
  | {
      kind: "user";
      text: string;
      t: number;
      files?: Attachment[];
      refs?: FileRef[];
      /** 一轮进行中引导进去的：这一轮还是原来那一轮 */
      steer?: true;
    }
  /** Deskmate 自动发的一轮话（下级的通知、上级派的任务）：不是主人说的 */
  | { kind: "notice"; text: string; t: number; from?: string }
  /** 正文按 Markdown 的块切好（blocks.ts）：流式时只有最后一块在变 */
  /** msg：最后一小块是哪条消息的（ACP messageId），换了就空一行另起一段 */
  | { kind: "text"; blocks: Blocks; msg?: string }
  /** end 没有 = 还在想 */
  | { kind: "thought"; text: string; start: number; end?: number; msg?: string }
  | { kind: "tools"; tools: ToolItem[] }
  | { kind: "plan"; entries: PlanEntry[] }
  | {
      kind: "ask";
      id: string;
      ask: AskContent;
      state: AskState;
      answer?: AskAnswer;
      /** 交给上级 agent 答的（不是等主人） */
      routed?: true;
    }
  /** 一轮没正常结束：cancelled、max_tokens、error…… */
  | { kind: "stop"; stop: string }
  | { kind: "context"; sources: ContextSource[] }
  | { kind: "error"; errorKey: string; detail?: string }
);

export interface Folded {
  items: ChatItem[];
  /** 已经叠进来的事件条数：推送带着 from，对得上才接着叠 */
  count: number;
  /** 一轮正在跑：从 turnStart 到 turnEnd */
  running: boolean;
  turnStart?: number;
  /**
   * 工具调用、提问的 id → 条目下标。条目只往后加、原地换，下标永不变，所以各版本共用一张只增的表，
   * 每推一批不用整张复制（长对话里这是每次推送最大的开销）。
   */
  index: Map<string, number>;
  /** 这一轮的计划清单在哪一条 */
  plan?: number;
}

export const EMPTY_FOLD: Folded = {
  items: [],
  count: 0,
  running: false,
  index: new Map(),
};

function applyTool(item: ToolItem, p: ToolPatch, t: number): ToolItem {
  const next = { ...item };
  if (p.title !== undefined) next.title = p.title;
  if (p.kind) next.toolKind = p.kind;
  if (p.status) next.status = p.status;
  if (
    (p.status === "completed" || p.status === "failed") &&
    next.end === undefined
  )
    next.end = t;
  if (p.input !== undefined) next.input = p.input;
  if (p.output !== undefined) next.output = p.output;
  if (p.append) next.output = keepTail(next.output + p.append, LIMITS.output);
  if (p.exit !== undefined) next.exit = p.exit;
  if (p.paths) next.paths = p.paths;
  if (p.diffs) next.diffs = p.diffs;
  if (p.mcp) next.mcp = p.mcp;
  if (p.result) next.result = p.result;
  return next;
}

/** 网关的一次调用并进一条：开始、结束两条按 id 合起来，后来的字段盖前面的 */
function applyCall(item: ToolItem, call: McpCall, t: number): ToolItem {
  const next: ToolItem = { ...item, call: { ...item.call, ...call } };
  // 只有网关这一条（agent 的卡没配上）：状态、标题跟网关走
  if (item.id.startsWith("gw:")) {
    if (call.title) next.title = call.title;
    next.status =
      call.state === "running"
        ? "in_progress"
        : call.state === "done"
          ? "completed"
          : "failed";
    if (call.state !== "running" && next.end === undefined) next.end = t;
  }
  return next;
}

/** 网关那次调用和 agent 报的那张卡是不是同一次：deskmate 网关、同一个工具名、参数（两边都有时）一样 */
const sameCall = (
  mcp: ToolItem["mcp"],
  call: Pick<McpCall, "tool" | "args">,
): boolean =>
  mcp !== undefined &&
  mcp.server === GATEWAY_SERVER &&
  mcp.tool === call.tool &&
  (mcp.args === undefined || call.args === undefined || mcp.args === call.args);

/** 有卡在等、而且等的都是上级 agent（没有一张是等主人的）：状态那一行说「等上级答复」，不说「等你答复」 */
export function waitingOnLead(items: readonly ChatItem[]): boolean {
  const pending = items.filter(
    (i) => i.kind === "ask" && i.state === "pending",
  );
  return (
    pending.length > 0 && pending.every((i) => i.kind === "ask" && i.routed)
  );
}

/** 开了一轮的那句主人的话。一轮进行中引导进去的不算：往回找「这一轮」的都要越过它 */
export const opensTurn = (item: { kind: string; steer?: true } | undefined) =>
  item?.kind === "user" && !item.steer;

/** 这一轮（往回到主人说的那句为止）里第一个满足 pick 的工具：回条目下标和工具 */
function findInTurn(
  items: ChatItem[],
  pick: (t: ToolItem) => boolean,
): { i: number; tool: ToolItem } | undefined {
  let found: { i: number; tool: ToolItem } | undefined;
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (!item || opensTurn(item)) break;
    if (item.kind !== "tools") continue;
    for (let k = item.tools.length - 1; k >= 0; k--) {
      const tool = item.tools[k];
      if (tool && pick(tool)) found = { i, tool };
    }
  }
  return found;
}

/** 工具有结果了，或者它那一轮已经结束（没等到结果）：不再算「正在跑」 */
export const toolSettled = (t: ToolItem): boolean =>
  t.status === "completed" || t.status === "failed" || t.end !== undefined;

const newTool = (id: string, t: number): ToolItem => ({
  id,
  title: "",
  toolKind: "other",
  status: "pending",
  output: "",
  paths: [],
  diffs: [],
  start: t,
});

/**
 * 一轮结束了，这一轮里 agent 没报完的工具调用（停掉、出错时常见）也就不在跑了：记下结束时间，界面不再转圈。
 * 从末尾往前找到这一轮主人说的那句为止。
 */
function closeTools(items: ChatItem[], t: number): void {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (!item || opensTurn(item)) return;
    if (item.kind === "tools" && !item.tools.every(toolSettled))
      items[i] = {
        ...item,
        tools: item.tools.map((x) => (toolSettled(x) ? x : { ...x, end: t })),
      };
  }
}

/** 上一小块和这一块分属两条消息（都带 id 且不同）：中间空一行，Markdown 里就是新的一段 */
const apart = (prev: string | undefined, next: string | undefined): string =>
  prev !== undefined && next !== undefined && prev !== next ? "\n\n" : "";

const msgOf = (msg: string | undefined) => (msg === undefined ? {} : { msg });

/** 记下最后一小块的消息 id；这块没带就把旧的去掉，不拿旧 id 去比后来的 */
function withMsg<T extends { msg?: string }>(
  item: T,
  msg: string | undefined,
): T {
  if (msg !== undefined) return { ...item, msg };
  if (item.msg === undefined) return item;
  const { msg: _drop, ...rest } = item;
  return rest as T;
}

/** events 是 prev 之后新来的那些；prev 不给就从头叠 */
export function foldChat(
  events: readonly ChatEvent[],
  prev: Folded = EMPTY_FOLD,
): Folded {
  // 从头叠的一份不能往空表的共用索引里写
  const index = prev.count === 0 ? new Map<string, number>() : prev.index;
  const items = prev.items.slice();
  let { running, turnStart, plan } = prev;
  let seq = prev.count;
  /** 下标落在这一份里才算（从旧版本接着叠时，共用索引里可能指向它没有、或别的条目；用的地方再核对 id） */
  const at = (key: string) => {
    const i = index.get(key);
    return i !== undefined && i < items.length ? i : undefined;
  };

  for (const e of events) {
    // 条目的名字（事件序号）只在新开一条时才拼：流式正文绝大多数是接在上一条后面
    const no = ++seq;
    const n = items.length;
    let last = items[n - 1];
    // 别的事来了：还开着的思考就此结束
    if (
      e.type !== "thought" &&
      last?.kind === "thought" &&
      last.end === undefined
    ) {
      last = items[n - 1] = { ...last, end: e.t };
    }
    switch (e.type) {
      case "user":
        items.push({
          kind: "user",
          key: `e${no}`,
          text: e.text,
          t: e.t,
          ...(e.files?.length ? { files: e.files } : {}),
          ...(e.refs?.length ? { refs: e.refs } : {}),
          ...(e.steer ? { steer: true as const } : {}),
        });
        break;
      case "notice":
        items.push(
          e.from === undefined
            ? { kind: "notice", key: `e${no}`, text: e.text, t: e.t }
            : {
                kind: "notice",
                key: `e${no}`,
                text: e.text,
                t: e.t,
                from: e.from,
              },
        );
        break;
      case "text":
        if (last?.kind === "text")
          items[n - 1] = {
            kind: "text",
            key: last.key,
            blocks: appendBlocks(last.blocks, apart(last.msg, e.msg) + e.text),
            ...msgOf(e.msg),
          };
        else
          items.push({
            kind: "text",
            key: `e${no}`,
            blocks: appendBlocks(newBlocks(), e.text),
            ...msgOf(e.msg),
          });
        break;
      case "thought":
        if (last?.kind === "thought" && last.end === undefined)
          items[n - 1] = withMsg(
            {
              ...last,
              text: keepTail(
                last.text + apart(last.msg, e.msg) + e.text,
                LIMITS.text,
              ),
            },
            e.msg,
          );
        else
          items.push({
            kind: "thought",
            key: `e${no}`,
            text: e.text,
            start: e.t,
            ...msgOf(e.msg),
          });
        break;
      case "tool": {
        const id = e.tool.id;
        const mine = (x: ToolItem) => x.id === id || x.alias === id;
        const i = at(`tool:${id}`);
        const item = i === undefined ? undefined : items[i];
        // 网关先到、开了一条只有它的：这张卡就并进那一条
        const early =
          item === undefined && e.tool.mcp
            ? findInTurn(
                items,
                (x) =>
                  x.alias === undefined &&
                  x.call !== undefined &&
                  x.id.startsWith("gw:") &&
                  sameCall(e.tool.mcp, x.call),
              )
            : undefined;
        if (early) {
          const group = items[early.i];
          if (group?.kind === "tools")
            items[early.i] = {
              ...group,
              tools: group.tools.map((x) =>
                x === early.tool
                  ? applyTool({ ...x, alias: id }, e.tool, e.t)
                  : x,
              ),
            };
          index.set(`tool:${id}`, early.i);
        } else if (
          i !== undefined &&
          item?.kind === "tools" &&
          item.tools.some(mine)
        ) {
          items[i] = {
            ...item,
            tools: item.tools.map((x) =>
              mine(x) ? applyTool(x, e.tool, e.t) : x,
            ),
          };
        } else {
          const tool = applyTool(newTool(e.tool.id, e.t), e.tool, e.t);
          if (last?.kind === "tools") {
            items[n - 1] = { ...last, tools: [...last.tools, tool] };
            index.set(`tool:${e.tool.id}`, n - 1);
          } else {
            items.push({ kind: "tools", key: `e${no}`, tools: [tool] });
            index.set(`tool:${e.tool.id}`, n);
          }
        }
        break;
      }
      case "mcp": {
        const key = `mcp:${e.call.id}`;
        let i = at(key);
        let hit =
          i === undefined
            ? undefined
            : (() => {
                const g = items[i];
                return g?.kind === "tools"
                  ? g.tools.find((x) => x.call?.id === e.call.id)
                  : undefined;
              })();
        if (!hit) {
          // agent 的卡先到：找这一轮里还没配上的同一次
          const f = findInTurn(
            items,
            (x) => x.call === undefined && sameCall(x.mcp, e.call),
          );
          if (f) {
            i = f.i;
            hit = f.tool;
          }
        }
        if (i !== undefined && hit) {
          const g = items[i];
          const target = hit;
          if (g?.kind === "tools")
            items[i] = {
              ...g,
              tools: g.tools.map((x) =>
                x === target ? applyCall(x, e.call, e.t) : x,
              ),
            };
          index.set(key, i);
          break;
        }
        // 配不上：单独一条，插在这一轮的工具后面（adr-028 §5）
        const tool = applyCall(
          { ...newTool(`gw:${e.call.id}`, e.t), toolKind: "mcp" },
          e.call,
          e.t,
        );
        if (last?.kind === "tools") {
          items[n - 1] = { ...last, tools: [...last.tools, tool] };
          index.set(key, n - 1);
        } else {
          items.push({ kind: "tools", key: `e${no}`, tools: [tool] });
          index.set(key, n);
        }
        break;
      }
      case "receipt": {
        const i = at(`mcp:${e.call}`);
        const g = i === undefined ? undefined : items[i];
        if (i !== undefined && g?.kind === "tools")
          items[i] = {
            ...g,
            tools: g.tools.map((x) =>
              x.call?.id === e.call ? { ...x, receipt: e.state } : x,
            ),
          };
        break;
      }
      case "plan": {
        const old = plan === undefined ? undefined : items[plan];
        if (plan !== undefined && old?.kind === "plan")
          items[plan] = { ...old, entries: e.entries };
        else {
          plan = n;
          items.push({ kind: "plan", key: `e${no}`, entries: e.entries });
        }
        break;
      }
      case "ask":
        index.set(`ask:${e.id}`, n);
        items.push({
          kind: "ask",
          key: `e${no}`,
          id: e.id,
          ask: e.ask,
          state: "pending",
          ...(e.routed ? { routed: true as const } : {}),
        });
        break;
      case "answer": {
        const i = at(`ask:${e.id}`);
        const old = i === undefined ? undefined : items[i];
        if (i !== undefined && old?.kind === "ask" && old.id === e.id)
          items[i] = e.answer
            ? { ...old, state: e.state, answer: e.answer }
            : { ...old, state: e.state };
        break;
      }
      case "turnStart":
        running = true;
        turnStart = e.t;
        plan = undefined;
        break;
      case "turnEnd":
        closeTools(items, e.t);
        if (e.stop !== "end_turn")
          items.push({ kind: "stop", key: `e${no}`, stop: e.stop });
        running = false;
        turnStart = undefined;
        break;
      case "context":
        items.push({ kind: "context", key: `e${no}`, sources: e.sources });
        break;
      case "error":
        items.push(
          e.detail === undefined
            ? { kind: "error", key: `e${no}`, errorKey: e.key }
            : {
                kind: "error",
                key: `e${no}`,
                errorKey: e.key,
                detail: e.detail,
              },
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

/** 推送 sessions.event 的 from 是这批第一条的序号：接得上就接着叠，有重叠跳过重的，中间缺了回 undefined 让调用方整个重取 */
export function applyPush(
  prev: Folded,
  from: number,
  events: readonly ChatEvent[],
): Folded | undefined {
  if (from > prev.count) return undefined;
  const fresh = from === prev.count ? events : events.slice(prev.count - from);
  return fresh.length === 0 ? prev : foldChat(fresh, prev);
}
