/**
 * 对话记录的事件（docs/adr-017-对话与项目.md §4）：server 把 ACP 的原始消息换成这几样，追加写进每个对话的 .jsonl，
 * 也原样推给界面。界面不认识 ACP，两家 agent 的差异（codex 的命令输出在 _meta 里之类）在 server 那一侧抹平。
 * 叠成界面上一条条的纯函数在 fold.ts。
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
  "other",
] as const;
export type ToolKind = (typeof TOOL_KINDS)[number];

export const TOOL_STATUSES = [
  "pending",
  "in_progress",
  "completed",
  "failed",
] as const;
export type ToolStatus = (typeof TOOL_STATUSES)[number];

/** 改了一个文件：新旧全文（太长的截掉，见 LIMITS） */
export interface ToolDiff {
  path: string;
  /** 新建的文件没有旧内容 */
  old: string | null;
  new: string;
}

/** 一次工具调用的一次更新：只带变了的字段，按 id 并进同一张卡 */
export interface ToolPatch {
  id: string;
  title?: string;
  kind?: ToolKind;
  status?: ToolStatus;
  /** 执行命令时是命令行，别的工具是参数的紧凑 JSON */
  input?: string;
  /** 整个换掉输出 */
  output?: string;
  /** 接在输出后面（codex 的命令输出是一段段来的） */
  append?: string;
  exit?: number;
  /** 涉及的文件 */
  paths?: string[];
  diffs?: ToolDiff[];
}

export const PLAN_STATUSES = ["pending", "in_progress", "completed"] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];
export interface PlanEntry {
  content: string;
  status: PlanStatus;
}

export const PERMISSION_KINDS = [
  "allow_once",
  "allow_always",
  "reject_once",
  "reject_always",
] as const;
export type PermissionKind = (typeof PERMISSION_KINDS)[number];

/** agent 要主人答复的一件事（adr-017 §5）：权限，或一张表单 */
export type AskContent =
  | {
      kind: "permission";
      /** 要做什么：命令行、要改的文件之类 */
      title: string;
      toolKind?: ToolKind;
      input?: string;
      /** 对应的工具卡（如果 agent 先发了那次工具调用） */
      toolId?: string;
      options: { id: string; name: string; kind: PermissionKind }[];
    }
  | {
      kind: "form";
      message: string;
      /** agent 给的 JSON Schema，原样留着；怎么画见 form.ts 的 describeForm */
      schema: Record<string, unknown>;
      toolId?: string;
    };

export type FormValue = string | number | boolean | string[];

export type AskAnswer =
  | { kind: "permission"; optionId: string }
  | {
      kind: "form";
      action: "accept" | "decline" | "cancel";
      content?: Record<string, FormValue>;
    };

/** pending 等主人；answered 主人答了；expired agent 进程没了答不回去；cancelled 这一轮被停了 */
export const ASK_STATES = [
  "pending",
  "answered",
  "expired",
  "cancelled",
] as const;
export type AskState = (typeof ASK_STATES)[number];

/** 每条都带 t（毫秒时间戳）：思考计时、一轮用时都按它算 */
export type ChatEvent = { t: number } & (
  | { type: "user"; text: string }
  | { type: "text"; text: string }
  | { type: "thought"; text: string }
  | { type: "tool"; tool: ToolPatch }
  | { type: "plan"; entries: PlanEntry[] }
  | { type: "ask"; id: string; ask: AskContent }
  | { type: "answer"; id: string; state: AskState; answer?: AskAnswer }
  | { type: "turnStart" }
  /** stop：ACP 的停止原因（end_turn、cancelled、max_tokens……），进程出错是 error */
  | { type: "turnEnd"; stop: string }
  /** 给主人看的出错：key 是词条的键 */
  | { type: "error"; key: string; detail?: string }
);
export type ChatEventType = ChatEvent["type"];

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

// ---- 收的一端逐项检查（硬规矩 4）：读回 .jsonl、界面收推送都用它 ----

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): string | undefined =>
  typeof v === "string" && v.length <= max ? v : undefined;
const oneOf = <T extends string>(
  list: readonly T[],
  v: unknown,
): T | undefined => list.find((x) => x === v);

function readTool(raw: unknown): ToolPatch | undefined {
  if (!isRec(raw)) return undefined;
  const id = str(raw.id, 200);
  if (!id) return undefined;
  const out: ToolPatch = { id };
  const title = str(raw.title, LIMITS.title + 1);
  if (title !== undefined) out.title = title;
  const kind = oneOf(TOOL_KINDS, raw.kind);
  if (kind) out.kind = kind;
  const status = oneOf(TOOL_STATUSES, raw.status);
  if (status) out.status = status;
  const input = str(raw.input, LIMITS.input + 1);
  if (input !== undefined) out.input = input;
  const output = str(raw.output, LIMITS.output + 1);
  if (output !== undefined) out.output = output;
  const append = str(raw.append, LIMITS.output + 1);
  if (append !== undefined) out.append = append;
  if (typeof raw.exit === "number" && Number.isInteger(raw.exit))
    out.exit = raw.exit;
  if (Array.isArray(raw.paths))
    out.paths = raw.paths.filter(
      (p): p is string => typeof p === "string" && p.length < 4096,
    );
  if (Array.isArray(raw.diffs)) {
    out.diffs = [];
    for (const d of raw.diffs) {
      if (!isRec(d)) continue;
      const path = str(d.path, 4096);
      const neu = str(d.new, LIMITS.diff + 1);
      const old = d.old === null ? null : str(d.old, LIMITS.diff + 1);
      if (path && neu !== undefined && old !== undefined)
        out.diffs.push({ path, old, new: neu });
    }
  }
  return out;
}

function readAsk(raw: unknown): AskContent | undefined {
  if (!isRec(raw)) return undefined;
  const toolId = str(raw.toolId, 200);
  if (raw.kind === "permission") {
    const title = str(raw.title, LIMITS.title + 1);
    if (title === undefined || !Array.isArray(raw.options)) return undefined;
    const options: { id: string; name: string; kind: PermissionKind }[] = [];
    for (const o of raw.options) {
      if (!isRec(o)) return undefined;
      const id = str(o.id, 200);
      const name = str(o.name, 200);
      const kind = oneOf(PERMISSION_KINDS, o.kind);
      if (!id || name === undefined || !kind) return undefined;
      options.push({ id, name, kind });
    }
    const out: AskContent = { kind: "permission", title, options };
    const toolKind = oneOf(TOOL_KINDS, raw.toolKind);
    if (toolKind) out.toolKind = toolKind;
    const input = str(raw.input, LIMITS.input + 1);
    if (input !== undefined) out.input = input;
    if (toolId) out.toolId = toolId;
    return out;
  }
  if (raw.kind === "form") {
    const message = str(raw.message, 10_000);
    if (message === undefined || !isRec(raw.schema)) return undefined;
    const out: AskContent = { kind: "form", message, schema: raw.schema };
    if (toolId) out.toolId = toolId;
    return out;
  }
  return undefined;
}

function readFormValue(v: unknown): FormValue | undefined {
  if (typeof v === "string") return v.length <= 10_000 ? v : undefined;
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "boolean") return v;
  if (
    Array.isArray(v) &&
    v.length <= 200 &&
    v.every((x) => typeof x === "string")
  )
    return v as string[];
  return undefined;
}

/** 主人的答复：接口收到的、存盘读回的都过这里 */
export function readAskAnswer(raw: unknown): AskAnswer | undefined {
  if (!isRec(raw)) return undefined;
  if (raw.kind === "permission") {
    const optionId = str(raw.optionId, 200);
    return optionId ? { kind: "permission", optionId } : undefined;
  }
  if (raw.kind !== "form") return undefined;
  const action = oneOf(["accept", "decline", "cancel"] as const, raw.action);
  if (!action) return undefined;
  if (raw.content === undefined) return { kind: "form", action };
  if (!isRec(raw.content)) return undefined;
  const content: Record<string, FormValue> = {};
  const entries = Object.entries(raw.content);
  if (entries.length > 100) return undefined;
  for (const [k, v] of entries) {
    const value = readFormValue(v);
    if (k.length > 200 || value === undefined) return undefined;
    content[k] = value;
  }
  return { kind: "form", action, content };
}

function readPlan(raw: unknown): PlanEntry[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: PlanEntry[] = [];
  for (const e of raw) {
    if (!isRec(e)) return undefined;
    const content = str(e.content, 4000);
    const status = oneOf(PLAN_STATUSES, e.status);
    if (content === undefined || !status) return undefined;
    out.push({ content, status });
  }
  return out;
}

/** 一条事件：形状不对回 undefined，由调用方丢掉 */
export function readChatEvent(raw: unknown): ChatEvent | undefined {
  if (!isRec(raw) || typeof raw.t !== "number" || !Number.isFinite(raw.t))
    return undefined;
  const t = raw.t;
  switch (raw.type) {
    case "user":
    case "text":
    case "thought": {
      const text = str(raw.text, LIMITS.text);
      return text === undefined ? undefined : { t, type: raw.type, text };
    }
    case "tool": {
      const tool = readTool(raw.tool);
      return tool ? { t, type: "tool", tool } : undefined;
    }
    case "plan": {
      const entries = readPlan(raw.entries);
      return entries ? { t, type: "plan", entries } : undefined;
    }
    case "ask": {
      const id = str(raw.id, 200);
      const ask = readAsk(raw.ask);
      return id && ask ? { t, type: "ask", id, ask } : undefined;
    }
    case "answer": {
      const id = str(raw.id, 200);
      const state = oneOf(ASK_STATES, raw.state);
      if (!id || !state) return undefined;
      if (raw.answer === undefined) return { t, type: "answer", id, state };
      const answer = readAskAnswer(raw.answer);
      return answer ? { t, type: "answer", id, state, answer } : undefined;
    }
    case "turnStart":
      return { t, type: "turnStart" };
    case "turnEnd": {
      const stop = str(raw.stop, 100);
      return stop ? { t, type: "turnEnd", stop } : undefined;
    }
    case "error": {
      const key = str(raw.key, 200);
      if (!key) return undefined;
      const detail = str(raw.detail, 4000);
      return detail === undefined
        ? { t, type: "error", key }
        : { t, type: "error", key, detail };
    }
    default:
      return undefined;
  }
}

/** 一串事件：坏的一条丢掉，不连累别的 */
export function readChatEvents(raw: unknown): ChatEvent[] {
  if (!Array.isArray(raw)) return [];
  const out: ChatEvent[] = [];
  for (const r of raw) {
    const e = readChatEvent(r);
    if (e) out.push(e);
  }
  return out;
}
