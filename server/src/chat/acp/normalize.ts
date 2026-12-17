import {
  type AskContent,
  type ChatEvent,
  keepTail,
  LIMITS,
  PERMISSION_KINDS,
  type PermissionKind,
  PLAN_STATUSES,
  type PlanEntry,
  TOOL_KINDS,
  TOOL_STATUSES,
  type ToolDiff,
  type ToolKind,
  type ToolPatch,
} from "../../contract/chat/events.ts";
import { HINT_KEY } from "../../contract/chat/form.ts";
import { isRec } from "../../contract/chat/shape.ts";
import {
  canonicalArgs,
  mcpResultOf,
  redactSecrets,
} from "../../contract/chat/tool-views.ts";
import type { ConfigOption, Usage } from "../../contract/chat/views.ts";
import type { AgentAdapter } from "../agents/adapter.ts";

/**
 * ACP 的原始消息 → 对话事件（adr-017 §4）。这里只读 ACP 标准字段；各家在标准之外的写法
 * （命令输出放哪、表单的提示）交给传进来的适配（agents/），这里不认识哪一家。
 * 纯函数，测试直接喂录下来的帧。
 */

/** 归一化只用到适配的这两样 */
export type Dialect = Pick<AgentAdapter, "tool" | "formHint">;

type Rec = Record<string, unknown>;
const str = (v: unknown): string | undefined =>
  typeof v === "string" ? v : undefined;

/** 会话本身的变化：标题、用量、配置项 */
export interface MetaPatch {
  title?: string;
  usage?: Usage;
  config?: ConfigOption[];
}

export interface Normalized {
  events: ChatEvent[];
  meta: MetaPatch;
}

/** ACP 的 configOptions（可能分组）拍平成 ConfigOption */
export function readConfigOptions(raw: unknown): ConfigOption[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: ConfigOption[] = [];
  for (const o of raw) {
    if (!isRec(o)) continue;
    const id = str(o.id);
    const name = str(o.name) ?? id;
    const value = str(o.currentValue);
    if (!id || !name || value === undefined) continue;
    const choices: ConfigOption["choices"] = [];
    const add = (c: unknown) => {
      if (!isRec(c)) return;
      if (Array.isArray(c.options)) {
        for (const g of c.options) add(g);
        return;
      }
      const v = str(c.value);
      if (v === undefined) return;
      const choice: ConfigOption["choices"][number] = {
        value: v,
        name: str(c.name) ?? v,
      };
      const d = str(c.description);
      if (d) choice.description = d.slice(0, 2000);
      choices.push(choice);
    };
    if (Array.isArray(o.options)) for (const c of o.options) add(c);
    const opt: ConfigOption = { id, name, value, choices };
    const category = str(o.category);
    if (category) opt.category = category;
    out.push(opt);
  }
  return out;
}

/** 命令行或参数：给卡片标题下那一行用 */
export function inputOf(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (isRec(raw)) {
    const cmd = raw.command ?? raw.cmd;
    if (typeof cmd === "string") return cmd.slice(0, LIMITS.input);
    if (Array.isArray(cmd) && cmd.every((c) => typeof c === "string"))
      return cmd.join(" ").slice(0, LIMITS.input);
  }
  try {
    return JSON.stringify(redactSecrets(raw)).slice(0, LIMITS.input);
  } catch {
    return undefined;
  }
}

const kindOf = (v: unknown): ToolKind | undefined =>
  v === undefined ? undefined : (TOOL_KINDS.find((k) => k === v) ?? "other");

/**
 * 认出 MCP 调用（adr-028 §6）：codex 把它报成 execute，`rawInput` 是 `{ server, tool, arguments }`，
 * `_meta.is_mcp_tool_call`，结果在 `rawOutput: { result, error }`。认出来种类改成 mcp，参数只留 arguments。
 * agy 的写法不一样，在它的适配文件里认。
 */
function mcpOf(u: Rec, p: ToolPatch): void {
  const raw = isRec(u.rawInput) ? u.rawInput : undefined;
  const server = str(raw?.server);
  const tool = str(raw?.tool);
  const flagged = isRec(u._meta) && u._meta.is_mcp_tool_call === true;
  const out = isRec(u.rawOutput) ? u.rawOutput : undefined;
  // 收尾那条更新常常只带 rawOutput：codex 的 MCP 结果是 { result: CallToolResult, error }，只有这两个键
  const mcpOut =
    out !== undefined &&
    Object.keys(out).every((k) => k === "result" || k === "error") &&
    ((isRec(out.result) && Array.isArray(out.result.content)) ||
      (out.result == null && out.error != null));
  if (!(server && tool && raw && "arguments" in raw) && !flagged && !mcpOut)
    return;
  p.kind = "mcp";
  if (server && tool) {
    const args = canonicalArgs(raw?.arguments);
    p.mcp = {
      server: server.slice(0, 200),
      tool: tool.slice(0, 200),
      ...(args === undefined ? {} : { args }),
    };
    const shown = inputOf(raw?.arguments ?? {});
    if (shown !== undefined) p.input = shown;
  }
  if (out) {
    const result = mcpResultOf(out.result);
    const error =
      str(out.error) ?? (isRec(out.error) ? str(out.error.message) : undefined);
    if (result) p.result = result;
    else if (error) p.result = { text: error.slice(0, 4000), error: true };
  }
}

/** tool_call / tool_call_update（还有权限请求里带的 toolCall）→ 一次更新 */
export function toolPatch(u: Rec, dialect: Dialect): ToolPatch | undefined {
  const id = str(u.toolCallId);
  if (!id) return undefined;
  const p: ToolPatch = { id };
  const title = str(u.title);
  if (title !== undefined) p.title = title.slice(0, LIMITS.title);
  const kind = kindOf(u.kind);
  if (kind) p.kind = kind;
  const status = TOOL_STATUSES.find((s) => s === u.status);
  if (status) p.status = status;
  const input = inputOf(u.rawInput);
  if (input !== undefined) p.input = input;
  mcpOf(u, p);

  const texts: string[] = [];
  const diffs: ToolDiff[] = [];
  if (Array.isArray(u.content)) {
    for (const c of u.content) {
      if (!isRec(c)) continue;
      if (c.type === "content" && isRec(c.content)) {
        const t = str(c.content.text);
        if (c.content.type === "text" && t !== undefined) texts.push(t);
      } else if (c.type === "diff") {
        const path = str(c.path);
        const neu = str(c.newText);
        if (path && neu !== undefined)
          diffs.push({
            path,
            old:
              typeof c.oldText === "string"
                ? keepTail(c.oldText, LIMITS.diff)
                : null,
            new: keepTail(neu, LIMITS.diff),
          });
      }
    }
  }
  if (texts.length > 0) p.output = keepTail(texts.join("\n"), LIMITS.output);
  if (diffs.length > 0) p.diffs = diffs;
  if (Array.isArray(u.locations)) {
    const paths = u.locations
      .map((l) => (isRec(l) ? str(l.path) : undefined))
      .filter((x): x is string => x !== undefined);
    if (paths.length > 0) p.paths = paths;
  }
  dialect.tool?.(u, p);
  return p;
}

function planOf(raw: unknown): PlanEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: PlanEntry[] = [];
  for (const e of raw) {
    if (!isRec(e)) continue;
    const content = str(e.content);
    const status = PLAN_STATUSES.find((s) => s === e.status) ?? "pending";
    if (content !== undefined)
      out.push({ content: content.slice(0, 4000), status });
  }
  return out;
}

/** 一条 session/update 的 update 字段 */
export function normalizeUpdate(
  update: unknown,
  t: number,
  dialect: Dialect,
): Normalized {
  const none: Normalized = { events: [], meta: {} };
  if (!isRec(update)) return none;
  switch (update.sessionUpdate) {
    case "agent_message_chunk":
    case "agent_thought_chunk": {
      const c = isRec(update.content) ? update.content : undefined;
      const text = c?.type === "text" ? str(c.text) : undefined;
      if (!text) return none;
      const type =
        update.sessionUpdate === "agent_message_chunk" ? "text" : "thought";
      // 哪条消息的：换了 id 界面另起一段，不和上一条连成一句
      const msg = str(update.messageId);
      return {
        events: [
          msg && msg.length <= 200 ? { t, type, text, msg } : { t, type, text },
        ],
        meta: {},
      };
    }
    case "tool_call":
    case "tool_call_update": {
      const tool = toolPatch(update, dialect);
      return tool ? { events: [{ t, type: "tool", tool }], meta: {} } : none;
    }
    case "plan":
      return {
        events: [{ t, type: "plan", entries: planOf(update.entries) }],
        meta: {},
      };
    case "session_info_update": {
      const title = str(update.title);
      return title
        ? { events: [], meta: { title: title.slice(0, 500) } }
        : none;
    }
    case "usage_update": {
      const { used, size } = update;
      return typeof used === "number" && typeof size === "number"
        ? { events: [], meta: { usage: { used, size } } }
        : none;
    }
    case "config_option_update": {
      const config = readConfigOptions(update.configOptions);
      return config ? { events: [], meta: { config } } : none;
    }
    default:
      // user_message_chunk（load 回放时）、available_commands_update、current_mode_update：不记
      return none;
  }
}

/** session/request_permission 的参数 → 权限卡 */
export function permissionAsk(
  params: unknown,
  dialect: Dialect,
): AskContent | undefined {
  if (
    !isRec(params) ||
    !isRec(params.toolCall) ||
    !Array.isArray(params.options)
  )
    return undefined;
  const tool = toolPatch(params.toolCall, dialect);
  const options: { id: string; name: string; kind: PermissionKind }[] = [];
  for (const o of params.options) {
    if (!isRec(o)) continue;
    const id = str(o.optionId);
    const kind = PERMISSION_KINDS.find((k) => k === o.kind);
    if (id && kind) options.push({ id, name: str(o.name) ?? id, kind });
  }
  if (options.length === 0) return undefined;
  const ask: AskContent = {
    kind: "permission",
    title: tool?.title ?? tool?.input ?? "",
    options,
  };
  if (tool?.kind) ask.toolKind = tool.kind;
  if (tool?.input !== undefined) ask.input = tool.input;
  if (tool) ask.toolId = tool.id;
  return ask;
}

/**
 * 表单的每道题按这家的写法认出提示，写进 `_meta.deskmate`（contract/chat/form.ts 只读这个）。
 * 不改传进来的对象；已经写过的照旧（存盘里的旧记录再过一遍也一样）
 */
export function withHints(schema: Rec, dialect: Dialect): Rec {
  const props = isRec(schema.properties) ? schema.properties : undefined;
  if (!props || !dialect.formHint) return schema;
  const names = new Set(Object.keys(props));
  const out: Rec = {};
  for (const [name, prop] of Object.entries(props)) {
    const hint = isRec(prop) ? dialect.formHint(name, prop, names) : undefined;
    out[name] =
      hint && isRec(prop) && Object.keys(hint).length > 0
        ? {
            ...prop,
            _meta: {
              ...(isRec(prop._meta) ? prop._meta : {}),
              [HINT_KEY]: hint,
            },
          }
        : prop;
  }
  return { ...schema, properties: out };
}

/** 存盘里的表单卡读出来时也过一遍（2026-12-04 之前记下的没有 `_meta.deskmate`） */
export function hintAsks(events: ChatEvent[], dialect: Dialect): ChatEvent[] {
  if (!dialect.formHint) return events;
  return events.map((e) =>
    e.type === "ask" && e.ask.kind === "form"
      ? { ...e, ask: { ...e.ask, schema: withHints(e.ask.schema, dialect) } }
      : e,
  );
}

/** elicitation/create 的参数 → 表单卡；只认 form 模式 */
export function formAsk(
  params: unknown,
  dialect: Dialect,
): AskContent | undefined {
  if (!isRec(params) || params.mode !== "form") return undefined;
  if (!isRec(params.requestedSchema)) return undefined;
  const ask: AskContent = {
    kind: "form",
    message: (str(params.message) ?? "").slice(0, 10_000),
    schema: withHints(params.requestedSchema, dialect),
  };
  const toolId = str(params.toolCallId);
  if (toolId) ask.toolId = toolId;
  return ask;
}
