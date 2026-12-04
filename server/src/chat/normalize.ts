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
} from "../contract/chat/events.ts";
import { isRec } from "../contract/chat/shape.ts";
import type { ConfigOption, Usage } from "../contract/chat/views.ts";

/**
 * ACP 的原始消息 → 对话事件（adr-017 §4）。两家的差异在这里抹平（adr-002 实测）：
 * - codex 执行命令的输出在 `_meta.terminal_output_delta.data`（一段段接上），退出码在 `_meta.terminal_exit`；
 * - agy 的在 `rawOutput: {output, exit_code}`；
 * - 命令行 codex 在 `rawInput.command`，agy 在 `rawInput.CommandLine`。
 * 纯函数，测试直接喂录下来的帧。
 */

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
    const cmd = raw.command ?? raw.CommandLine ?? raw.cmd;
    if (typeof cmd === "string") return cmd.slice(0, LIMITS.input);
    if (Array.isArray(cmd) && cmd.every((c) => typeof c === "string"))
      return cmd.join(" ").slice(0, LIMITS.input);
  }
  try {
    return JSON.stringify(raw).slice(0, LIMITS.input);
  } catch {
    return undefined;
  }
}

const kindOf = (v: unknown): ToolKind | undefined =>
  v === undefined ? undefined : (TOOL_KINDS.find((k) => k === v) ?? "other");

/** tool_call / tool_call_update（还有权限请求里带的 toolCall）→ 一次更新 */
export function toolPatch(u: Rec): ToolPatch | undefined {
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
  // agy：rawOutput {output, exit_code}；codex 的 rawOutput 只有 exit_code
  if (isRec(u.rawOutput)) {
    const out = str(u.rawOutput.output);
    if (out !== undefined && p.output === undefined)
      p.output = keepTail(out, LIMITS.output);
    if (typeof u.rawOutput.exit_code === "number")
      p.exit = u.rawOutput.exit_code;
  }
  // codex：输出在 _meta 里一段段来
  const meta = isRec(u._meta) ? u._meta : undefined;
  if (meta && isRec(meta.terminal_output_delta)) {
    const data = str(meta.terminal_output_delta.data);
    if (data) p.append = data;
  }
  if (meta && isRec(meta.terminal_exit)) {
    const code = meta.terminal_exit.exit_code;
    if (typeof code === "number") p.exit = code;
  }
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
export function normalizeUpdate(update: unknown, t: number): Normalized {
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
      const tool = toolPatch(update);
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
export function permissionAsk(params: unknown): AskContent | undefined {
  if (
    !isRec(params) ||
    !isRec(params.toolCall) ||
    !Array.isArray(params.options)
  )
    return undefined;
  const tool = toolPatch(params.toolCall);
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

/** elicitation/create 的参数 → 表单卡；只认 form 模式 */
export function formAsk(params: unknown): AskContent | undefined {
  if (!isRec(params) || params.mode !== "form") return undefined;
  if (!isRec(params.requestedSchema)) return undefined;
  const ask: AskContent = {
    kind: "form",
    message: (str(params.message) ?? "").slice(0, 10_000),
    schema: params.requestedSchema,
  };
  const toolId = str(params.toolCallId);
  if (toolId) ask.toolId = toolId;
  return ask;
}
