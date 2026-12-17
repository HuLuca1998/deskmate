import { randomBytes } from "node:crypto";
import { readEffect, type ToolEffect } from "../contract/mcp.ts";
import type { ToolResult } from "./downstream.ts";
import { readToolResult } from "./downstream.ts";

/**
 * 插件用 ctx.tools 交来的工具（adr-004 §6、adr-016 §1）：工具的处理函数留在插件的沙箱里，
 * 调用时经插件自己的推送流发一条 tool.call 过去，插件做完 POST toolResult 回来。
 */

export interface PluginTool {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** 插件自己标的影响：外来插件的只用来显示（adr-009 §6） */
  effect: ToolEffect;
}

export interface ToolCallEvent {
  type: "tool.call";
  callId: string;
  name: string;
  args: unknown;
  /** 哪个对话的 agent 在调（adr-022 §4）；不是从对话来的（命令行挂载）没有 */
  origin?: ToolOrigin;
}

/** 主人点了回执的撤回 / 恢复（adr-027 §9.4）：经同一条推送流发给插件，插件照样 POST toolResult 交回 */
export interface ReceiptCallEvent {
  type: "receipt.call";
  callId: string;
  action: "undo" | "redo";
  /** 插件自己在回执里给的编号 */
  receipt: string;
}

/** 对话第一轮发出前来要开场文字（adr-027 §9.1）：插件照样 POST toolResult 交回 */
export interface ContextCallEvent {
  type: "context.call";
  callId: string;
  request: {
    session: string;
    project: string;
    projectName?: string;
    agent: string;
    audience: "owner" | "peer";
    /** 这个插件在本项目被勾选的资源 id（插件接口 2.3，adr-032 §4） */
    resources?: string[];
  };
}

type HubEvent = ToolCallEvent | ReceiptCallEvent | ContextCallEvent;

export interface ToolOrigin {
  session: string;
  project: string;
  /** 项目名（插件接口 1.11）：给插件显示用，不给路径 */
  projectName?: string;
  /** 哪家 agent 在调（插件接口 3.0） */
  agent?: string;
  /** 谁在问（adr-027 §9.3）：现在都是主人自己 */
  audience: "owner" | "peer";
  /** 这个插件在本项目被勾选的资源 id（插件接口 2.3，adr-032 §4）；宿主在发出前填 */
  resources?: string[];
}

const MAX_TOOLS = 32;
const CALL_TIMEOUT_MS = 60_000;
const RECEIPT_TIMEOUT_MS = 15_000;

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** 插件交来的一组工具：跨进程来的，逐项查，坏的整组不收 */
export function readPluginTools(raw: unknown): PluginTool[] | undefined {
  if (!Array.isArray(raw) || raw.length > MAX_TOOLS) return undefined;
  const out: PluginTool[] = [];
  for (const item of raw) {
    const t = record(item);
    if (
      !t ||
      typeof t.name !== "string" ||
      !/^[a-z][a-z0-9_]{0,47}$/.test(t.name) ||
      out.some((x) => x.name === t.name) ||
      typeof t.description !== "string" ||
      t.description.length === 0 ||
      t.description.length > 1000
    )
      return undefined;
    const schema =
      t.inputSchema === undefined ? { type: "object" } : record(t.inputSchema);
    if (!schema || JSON.stringify(schema).length > 8000) return undefined;
    const title =
      typeof t.title === "string" && t.title.length <= 40 ? t.title : undefined;
    out.push({
      name: t.name,
      ...(title ? { title } : {}),
      description: t.description,
      inputSchema: schema,
      effect: readEffect(t.effect) ?? "outward",
    });
  }
  return out;
}

export class PluginToolHub {
  private readonly tools = new Map<string, PluginTool[]>();
  private readonly listeners = new Map<string, Set<(e: HubEvent) => void>>();
  private readonly pending = new Map<
    string,
    { plugin: string; done(r: ToolResult): void }
  >();
  private readonly onChange: () => void;
  /** 每个工具等多久（插件接口 3.0：清单 commands.<命令>.timeout 再多等 5 秒）；没登记的用 60 秒 */
  private readonly timeouts = new Map<string, Map<string, number>>();
  /** 项目资源（adr-032 §4）：装配时填；没填就是谁都没勾 */
  resourcesOf: (plugin: string, project: string) => string[] = () => [];

  constructor(onChange: () => void) {
    this.onChange = onChange;
  }

  /** 插件（重新）登记它的全部工具；空数组等于撤回。timeouts：工具名 → 等多久（毫秒） */
  set(
    plugin: string,
    tools: PluginTool[],
    timeouts?: ReadonlyMap<string, number>,
  ): void {
    if (tools.length === 0) this.tools.delete(plugin);
    else this.tools.set(plugin, tools);
    if (timeouts?.size) this.timeouts.set(plugin, new Map(timeouts));
    else this.timeouts.delete(plugin);
    this.onChange();
  }

  /** 插件停了：工具收掉，没答完的调用回错误 */
  clear(plugin: string): void {
    const had = this.tools.delete(plugin);
    this.timeouts.delete(plugin);
    for (const [id, p] of this.pending) {
      if (p.plugin !== plugin) continue;
      this.pending.delete(id);
      p.done(errorResult("The plugin stopped before answering."));
    }
    if (had) this.onChange();
  }

  list(plugin: string): PluginTool[] | undefined {
    return this.tools.get(plugin);
  }

  plugins(): string[] {
    return [...this.tools.keys()];
  }

  /** 插件的推送流订阅调用 */
  subscribe(plugin: string, fn: (e: HubEvent) => void): () => void {
    let set = this.listeners.get(plugin);
    if (!set) {
      set = new Set();
      this.listeners.set(plugin, set);
    }
    set.add(fn);
    return () => set.delete(fn);
  }

  call(
    plugin: string,
    name: string,
    args: unknown,
    origin?: ToolOrigin,
  ): Promise<ToolResult> {
    const wait = this.timeouts.get(plugin)?.get(name) ?? CALL_TIMEOUT_MS;
    return this.send(plugin, wait, (callId) => ({
      type: "tool.call",
      callId,
      name,
      args,
      ...(origin
        ? {
            origin: {
              ...origin,
              resources: this.resourcesOf(plugin, origin.project),
            },
          }
        : {}),
    }));
  }

  /** 让插件撤回 / 恢复它交过的一张回执；插件没在跑、没答都回错误结果 */
  receipt(
    plugin: string,
    action: "undo" | "redo",
    receipt: string,
  ): Promise<ToolResult> {
    return this.send(plugin, RECEIPT_TIMEOUT_MS, (callId) => ({
      type: "receipt.call",
      callId,
      action,
      receipt,
    }));
  }

  /** 要一段开场文字；限时由调用方定（800 毫秒） */
  context(
    plugin: string,
    request: ContextCallEvent["request"],
    timeoutMs: number,
  ): Promise<ToolResult> {
    return this.send(plugin, timeoutMs, (callId) => ({
      type: "context.call",
      callId,
      request: {
        ...request,
        resources: this.resourcesOf(plugin, request.project),
      },
    }));
  }

  private send(
    plugin: string,
    timeoutMs: number,
    event: (callId: string) => HubEvent,
  ): Promise<ToolResult> {
    const fns = this.listeners.get(plugin);
    if (!fns || fns.size === 0)
      return Promise.resolve(errorResult("The plugin is not running."));
    const callId = randomBytes(9).toString("base64url");
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(callId);
        resolve(errorResult("The plugin did not answer in time."));
      }, timeoutMs);
      this.pending.set(callId, {
        plugin,
        done: (r) => {
          clearTimeout(timer);
          resolve(r);
        },
      });
      [...fns].at(-1)?.(event(callId));
    });
  }

  /** 插件交回结果；不是它发起的、已经答过的不收。调用只发给最后连上的那条后台流 */
  answer(plugin: string, raw: unknown): boolean {
    const r = record(raw);
    const callId = typeof r?.callId === "string" ? r.callId : "";
    const p = this.pending.get(callId);
    if (!p || p.plugin !== plugin) return false;
    this.pending.delete(callId);
    if (typeof r?.error === "string")
      p.done(errorResult(r.error.slice(0, 1000)));
    else {
      // 视图数据只给界面：先量 content 的大小，再挂上 view（网关记下后摘掉）
      const view = record(r?.result)?.view;
      const out = capResult(readToolResult(r?.result));
      p.done(view === undefined || out.isError ? out : { ...out, view });
    }
    return true;
  }
}

export function errorResult(message: string): ToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

/** 工具的结果太大就换成一句错误：免得一次塞满 agent 的上下文（插件的、下游服务的都过这一道） */
export function capResult(r: ToolResult): ToolResult {
  return JSON.stringify(r).length > 200_000
    ? errorResult("The tool returned a result larger than 200 KB.")
    : r;
}
