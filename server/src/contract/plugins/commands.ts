/**
 * 插件接口 3.0 的命令段（docs/adr-034-插件改成命令.md）：插件的后台是一组命令，宿主有调用时才起进程。
 * 清单里静态写给 agent 的工具（tools）、什么事跑哪条命令（on）、个别命令的超时（commands），
 * 宿主不起插件就知道这些。清单来自外人的仓库，当 unknown 逐项检查，坏的记下字段路径。
 */

import { record } from "../chat/shape.ts";
import { readEffect, type ToolEffect } from "../mcp.ts";

/** 命令名：小写字母开头，字母、数字、点、下划线、连字符（workspace 的 git.status 这类） */
export const COMMAND = /^[a-z][a-zA-Z0-9._-]{0,63}$/;
/** 给 agent 的工具名（MCP 的约定） */
const TOOL_NAME = /^[a-z][a-z0-9_]{0,47}$/;
const MAX_TOOLS = 32;
const MAX_TRIGGERS = 16;
const MAX_PATHS = 8;
/** 一次性命令默认多久没答就杀：页面点一下、agent 调一次工具都够了 */
export const DEFAULT_TIMEOUT_S = 30;
/** agent 调工具时命令没写超时的默认值：和 2.x 的工具调用一样等 60 秒 */
export const TOOL_TIMEOUT_S = 60;
/** 个别命令能放宽到多久（git push、跑很久的远程命令） */
export const MAX_TIMEOUT_S = 600;
/** 定时触发最短多久一次：有组件露着时 1 秒（进程保温，见 adr-034 §2.1），没人看时 1 分钟 */
export const MIN_EVERY_VISIBLE_MS = 1000;
export const MIN_EVERY_IDLE_MS = 60_000;

export interface PluginToolSpec {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** 插件自己标的影响：只用来显示（adr-009 §6） */
  effect: ToolEffect;
  /** 跑哪条命令；不写就是工具名 */
  command: string;
}

export interface PluginTrigger {
  command: string;
  /** 只在这些组件露着时才算；露出来那一刻先跑一次 */
  visible?: string[];
  /** 隔多久跑一次（毫秒） */
  everyMs?: number;
  /** 正在播放变了（换歌、暂停、拖进度） */
  media?: true;
  /** 这些路径（`~/` 开头或绝对路径）里有东西变了 */
  paths?: string[];
  /** 主人改了这个插件的设置 */
  settings?: true;
  /** 主人删了对话（插件接口 3.2）：命令收 { sessions: 对话 id[] }，清自己按对话存的东西 */
  chatDeleted?: true;
}

export interface PluginCommands {
  tools: PluginToolSpec[];
  triggers: PluginTrigger[];
  /** 个别命令的超时（秒）；没写的用 DEFAULT_TIMEOUT_S */
  timeouts: Record<string, number>;
}

const command = (v: unknown): string | undefined =>
  typeof v === "string" && COMMAND.test(v) ? v : undefined;

/** `500ms`、`2s`、`10m`、`6h` → 毫秒 */
export function readDuration(v: unknown): number | undefined {
  if (typeof v !== "string") return undefined;
  const m = /^(\d{1,5})(ms|s|m|h)$/.exec(v);
  if (!m) return undefined;
  const unit = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 }[m[2] as string];
  const ms = Number(m[1]) * (unit ?? 0);
  return ms > 0 && ms <= 24 * 3_600_000 ? ms : undefined;
}

/** 一个给 agent 的工具；坏的回 undefined */
export function readToolSpec(raw: unknown): PluginToolSpec | undefined {
  const t = record(raw);
  if (
    !t ||
    typeof t.name !== "string" ||
    !TOOL_NAME.test(t.name) ||
    typeof t.description !== "string" ||
    t.description.length === 0 ||
    t.description.length > 1000
  )
    return undefined;
  const schema =
    t.inputSchema === undefined ? { type: "object" } : record(t.inputSchema);
  if (!schema || JSON.stringify(schema).length > 8000) return undefined;
  if (
    t.title !== undefined &&
    (typeof t.title !== "string" || t.title.length > 40)
  )
    return undefined;
  const cmd = t.command === undefined ? t.name : command(t.command);
  if (!cmd) return undefined;
  return {
    name: t.name,
    ...(typeof t.title === "string" && t.title ? { title: t.title } : {}),
    description: t.description,
    inputSchema: schema,
    effect: readEffect(t.effect) ?? "outward",
    command: cmd,
  };
}

const PATH = /^(?:~\/|\/)[^\0]{0,511}$/;

function readTrigger(
  raw: unknown,
  widgets: readonly string[],
): PluginTrigger | undefined {
  const r = record(raw);
  const cmd = command(r?.command);
  if (!r || !cmd) return undefined;
  const out: PluginTrigger = { command: cmd };
  if (r.visible !== undefined) {
    const list = Array.isArray(r.visible) ? r.visible : [r.visible];
    if (
      list.length === 0 ||
      list.length > 16 ||
      !list.every((w) => typeof w === "string" && widgets.includes(w))
    )
      return undefined;
    out.visible = [...new Set(list as string[])];
  }
  if (r.every !== undefined) {
    const ms = readDuration(r.every);
    const min = out.visible ? MIN_EVERY_VISIBLE_MS : MIN_EVERY_IDLE_MS;
    if (ms === undefined || ms < min) return undefined;
    out.everyMs = ms;
  }
  if (r.media !== undefined) {
    if (r.media !== true) return undefined;
    out.media = true;
  }
  if (r.paths !== undefined) {
    if (
      !Array.isArray(r.paths) ||
      r.paths.length === 0 ||
      r.paths.length > MAX_PATHS ||
      !r.paths.every((p) => typeof p === "string" && PATH.test(p))
    )
      return undefined;
    out.paths = r.paths as string[];
  }
  if (r.settings !== undefined) {
    if (r.settings !== true) return undefined;
    out.settings = true;
  }
  if (r.chatDeleted !== undefined) {
    if (r.chatDeleted !== true) return undefined;
    out.chatDeleted = true;
  }
  // 什么事都没写的触发器不跑；只写了 visible 的是「露出来时跑一次」
  const fires =
    out.everyMs !== undefined ||
    out.media ||
    out.paths !== undefined ||
    out.settings ||
    out.chatDeleted ||
    out.visible !== undefined;
  return fires ? out : undefined;
}

/**
 * 读清单里的 tools、on、commands。widgets 是清单里固定样式组件的 id（触发器只能指它们）；
 * 有 main 才能有这些，没 main 的插件写了算错。
 */
export function readCommands(
  raw: Record<string, unknown>,
  widgets: readonly string[],
  hasMain: boolean,
  errors: string[],
): PluginCommands {
  const out: PluginCommands = { tools: [], triggers: [], timeouts: {} };
  if (raw.tools !== undefined) {
    if (!Array.isArray(raw.tools) || raw.tools.length > MAX_TOOLS || !hasMain)
      errors.push("tools");
    else
      raw.tools.forEach((item, i) => {
        const t = readToolSpec(item);
        if (!t || out.tools.some((x) => x.name === t.name))
          errors.push(`tools.${i}`);
        else out.tools.push(t);
      });
  }
  if (raw.on !== undefined) {
    if (!Array.isArray(raw.on) || raw.on.length > MAX_TRIGGERS || !hasMain)
      errors.push("on");
    else
      raw.on.forEach((item, i) => {
        const t = readTrigger(item, widgets);
        if (!t) errors.push(`on.${i}`);
        else out.triggers.push(t);
      });
  }
  if (raw.commands !== undefined) {
    const c = record(raw.commands);
    if (!c || !hasMain) errors.push("commands");
    else
      for (const [name, opts] of Object.entries(c)) {
        const o = record(opts);
        const timeout = o?.timeout;
        if (
          !command(name) ||
          !o ||
          typeof timeout !== "number" ||
          !Number.isInteger(timeout) ||
          timeout < 1 ||
          timeout > MAX_TIMEOUT_S
        )
          errors.push(`commands.${name}`);
        else out.timeouts[name] = timeout;
      }
  }
  return out;
}
