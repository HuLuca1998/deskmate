import { readAttachments, readFileRefs } from "./attachments.ts";
import {
  arr,
  bool,
  dict,
  int,
  isRec,
  lit,
  nullable,
  num,
  type Out,
  obj,
  opt,
  type Shape,
  str,
  tagged,
} from "./shape.ts";
import { mcpCall, readMcpResult } from "./tool-views.ts";

/**
 * 对话记录的事件（docs/adr-017-对话与项目.md §4）：server 把 ACP 的原始消息换成这几样，追加写进每个对话的 .jsonl，
 * 也原样推给界面。界面不认识 ACP，两家 agent 的差异在 server 那一侧抹平。叠成界面条目的纯函数在 fold.ts。
 * 形状只在这里声明一遍：检查（读回 .jsonl、收推送、收接口）和类型都从它来。
 */

export const TOOL_KINDS = [
  "read",
  "edit",
  "delete",
  "move",
  "search",
  "execute",
  "think",
  "fetch",
  "switch_mode",
  /** MCP 工具调用（agent 自己的或经 Deskmate 网关的）：codex 报成 execute，normalize 认出来改成这个（adr-028 §6） */
  "mcp",
  "other",
] as const;
/** 回执的状态：撤回了、又恢复了 */
export const RECEIPT_STATES = ["undone", "redone"] as const;
export type ReceiptState = (typeof RECEIPT_STATES)[number];
export const TOOL_STATUSES = [
  "pending",
  "in_progress",
  "completed",
  "failed",
] as const;
export const PLAN_STATUSES = ["pending", "in_progress", "completed"] as const;
export const PERMISSION_KINDS = [
  "allow_once",
  "allow_always",
  "reject_once",
  "reject_always",
] as const;
/** pending 等主人；answered 答了；expired agent 进程没了答不回去；cancelled 这一轮被停了 */
export const ASK_STATES = [
  "pending",
  "answered",
  "expired",
  "cancelled",
] as const;
export type ToolKind = (typeof TOOL_KINDS)[number];
export type ToolStatus = (typeof TOOL_STATUSES)[number];
export type PermissionKind = (typeof PERMISSION_KINDS)[number];
export type AskState = (typeof ASK_STATES)[number];

/** 存盘、推送时的上限：命令输出、文件全文可能很大，只留尾巴 */
export const LIMITS = {
  text: 200_000,
  output: 64_000,
  diff: 64_000,
  input: 4_000,
  title: 500,
} as const;

/** 留尾巴：命令输出最后的几行最有用 */
export function keepTail(text: string, max: number): string {
  return text.length > max ? `…${text.slice(text.length - max + 1)}` : text;
}

const id = str(200);
const record: Shape<Record<string, unknown>> = (v) =>
  isRec(v) ? v : undefined;

/** 改了一个文件：新旧全文（新建的没有旧的） */
const toolDiff = obj({
  path: str(),
  old: nullable(str(LIMITS.diff + 1)),
  new: str(LIMITS.diff + 1),
});
/**
 * 一次工具调用的一次更新：只带变了的字段，按 id 并进同一张卡。input 是命令行或参数的紧凑 JSON；
 * output 整个换掉，append 接在后面（codex 的命令输出一段段来）。
 */
const toolPatch = obj({
  id,
  title: opt(str(LIMITS.title + 1)),
  kind: opt(lit(TOOL_KINDS)),
  status: opt(lit(TOOL_STATUSES)),
  input: opt(str(LIMITS.input + 1)),
  output: opt(str(LIMITS.output + 1)),
  append: opt(str(LIMITS.output + 1)),
  exit: opt(int),
  paths: opt(arr(str(), 1000)),
  diffs: opt(arr(toolDiff, 200)),
  /** 是 MCP 调用：哪个服务的哪个工具，参数的规范写法（和网关那一侧配对用，adr-028 §5） */
  mcp: opt(obj({ server: str(200), tool: str(200), args: opt(str(4_001)) })),
  /** agent 报来的 MCP 结果（codex 的 rawOutput） */
  result: opt(readMcpResult),
});
const planEntry = obj({ content: str(4000), status: lit(PLAN_STATUSES) });

/** agent 要主人答复的一件事（adr-017 §5）：权限（toolId 是对应的工具卡），或一张表单（schema 原样留着，见 form.ts） */
const askContent = tagged("kind", {
  permission: obj({
    title: str(LIMITS.title + 1),
    toolKind: opt(lit(TOOL_KINDS)),
    input: opt(str(LIMITS.input + 1)),
    toolId: opt(id),
    options: arr(
      obj({ id, name: str(200), kind: lit(PERMISSION_KINDS) }),
      50,
      true,
    ),
  }),
  form: obj({ message: str(10_000), schema: record, toolId: opt(id) }),
});

const formValue: Shape<string | number | boolean | string[]> = (v) =>
  typeof v === "string"
    ? str(10_000)(v)
    : typeof v === "boolean"
      ? v
      : (num(v) ?? arr(str(10_000), 200, true)(v));

const askAnswer = tagged("kind", {
  permission: obj({ optionId: id }),
  form: obj({
    action: lit(["accept", "decline", "cancel"] as const),
    content: opt(dict(formValue, 100)),
  }),
});

const t = num;
/** 一个插件这次带了什么：不存原文，只记条目和字数；late 是 800 毫秒没赶上 */
const contextSource = obj({
  plugin: str(64),
  items: arr(obj({ id: str(120), title: str(200) }), 50, true),
  chars: num,
  late: opt(bool),
});
/** agent 说的话、想的：msg 是 ACP 的 messageId，同一条消息的小块共用一个，换了就是新的一条 */
const said = obj({ t, text: str(LIMITS.text), msg: opt(str(200)) });
/** 每条都带 t（毫秒时间戳）：思考计时按它算。turnEnd 的 stop 是 ACP 的停止原因，进程出错是 error；error 的 key 是词条的键 */
const chatEvent = tagged("type", {
  /** 主人说的话；files 是带的附件、refs 是文字里认出来的 @ 引用（adr-031），旧记录没有 */
  user: obj({
    t,
    text: str(LIMITS.text),
    files: opt(readAttachments),
    refs: opt(readFileRefs),
  }),
  /**
   * Deskmate 自动发给 agent 的一轮话（adr-026 §3.8）：下级完成、要决策，或上级派来的任务、改的方向。
   * 不是主人说的，界面不画成主人的话。from 是来自哪个对话（没有就是 Deskmate 自己）
   */
  notice: obj({ t, text: str(LIMITS.text), from: opt(id) }),
  text: said,
  thought: said,
  tool: obj({ t, tool: toolPatch }),
  plan: obj({ t, entries: arr(planEntry, 500, true) }),
  ask: obj({ t, id, ask: askContent }),
  answer: obj({ t, id, state: lit(ASK_STATES), answer: opt(askAnswer) }),
  /** 网关记的一次 MCP 调用（adr-028 §5） */
  mcp: obj({ t, call: mcpCall }),
  /** 主人点了回执的撤回 / 恢复，插件做完的结果（adr-027 §9.4）；call 是网关那次调用的 id */
  receipt: obj({ t, call: str(120), state: lit(RECEIPT_STATES) }),
  /** 第一轮发出前插件带给 agent 的开场文字（adr-027 §9.1） */
  context: obj({ t, sources: arr(contextSource, 16, true) }),
  turnStart: obj({ t }),
  turnEnd: obj({ t, stop: str(100) }),
  error: obj({ t, key: str(200), detail: opt(str(4000)) }),
});

export type ToolDiff = Out<typeof toolDiff>;
export type ContextSource = Out<typeof contextSource>;
export type ToolPatch = Out<typeof toolPatch>;
export type PlanEntry = Out<typeof planEntry>;
export type AskContent = Out<typeof askContent>;
export type FormValue = Out<typeof formValue>;
export type AskAnswer = Out<typeof askAnswer>;
export type ChatEvent = Out<typeof chatEvent>;

export const readChatEvent = chatEvent;
export const readAskContent = askContent;
/** 主人的答复：接口收到的、存盘读回的都过这里 */
export const readAskAnswer = askAnswer;
/** 一串事件：坏的一条丢掉，不连累别的 */
export const readChatEvents = (raw: unknown): ChatEvent[] =>
  arr(chatEvent, Number.POSITIVE_INFINITY)(raw) ?? [];
