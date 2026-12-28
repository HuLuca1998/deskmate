import { randomBytes } from "node:crypto";
import { record } from "../contract/chat/shape.ts";
import {
  type McpEntry,
  readApproval,
  readEffect,
  readTransport,
  type ToolApproval,
  type ToolEffect,
} from "../contract/mcp.ts";
import { readLabel } from "../contract/plugins/settings-fields.ts";
import { type DownstreamTool, readTools } from "./downstream.ts";

/**
 * MCP 登记表存盘的样子（config/mcp-v1.json）：主人加的服务、每个服务的开关和每个工具的设置、
 * 最近一次拿到的工具清单、发出去的挂载。读回来逐项检查，坏的丢掉（docs/rules/05-electron.md §3）。
 * 密钥不在这里，在 mcp-secrets-v1.json，加密存。
 */

export interface ToolSetting {
  enabled?: boolean;
  approval?: ToolApproval;
  /** 主人改标的影响；只有主人标的「只看」才进只读会话（adr-016 §5） */
  effect?: ToolEffect;
}

export interface ServerSetting {
  enabled: boolean;
  /** 整个服务的默认「调用前」：没单独设过的工具按它（工具清单还没拿到时也能先设） */
  approval?: ToolApproval;
  tools: Record<string, ToolSetting>;
  /** 最近一次拿到的工具：服务没启动时管理器照样能列出来 */
  cache: DownstreamTool[];
}

export interface Mount {
  token: string;
  label: string;
  readonly: boolean;
  at: number;
  /** 外部管理者的挂载（adr-036）：只拿 jobs__* 这一组，不拿插件和 MCP 服务的工具；不会因为挂载多了被挤掉 */
  role?: "manager";
}

export interface McpState {
  owners: McpEntry[];
  servers: Record<string, ServerSetting>;
  mounts: Mount[];
}

export const SERVER_ID = /^(owner|plugin)\.[a-z0-9_.-]{1,80}$/;
const TOKEN = /^[A-Za-z0-9_-]{20,64}$/;

function readToolSetting(raw: unknown): ToolSetting | undefined {
  const r = record(raw);
  if (!r) return undefined;
  const out: ToolSetting = {};
  if (typeof r.enabled === "boolean") out.enabled = r.enabled;
  const approval = readApproval(r.approval);
  if (approval) out.approval = approval;
  const effect = readEffect(r.effect);
  if (effect) out.effect = effect;
  return out;
}

function readServerSetting(raw: unknown): ServerSetting | undefined {
  const r = record(raw);
  if (!r || typeof r.enabled !== "boolean") return undefined;
  const tools: Record<string, ToolSetting> = {};
  for (const [name, v] of Object.entries(record(r.tools) ?? {})) {
    const got = readToolSetting(v);
    if (got && /^[\w.-]{1,128}$/.test(name)) tools[name] = got;
  }
  const approval = readApproval(r.approval);
  return {
    enabled: r.enabled,
    ...(approval ? { approval } : {}),
    tools,
    cache: readTools({ tools: r.cache }),
  };
}

function readOwner(raw: unknown): McpEntry | undefined {
  const r = record(raw);
  if (!r || typeof r.id !== "string" || !SERVER_ID.test(r.id)) return undefined;
  const name = readLabel(r.name, 40);
  const transport = readTransport(record(r.transport) ?? {});
  if (!name || !transport) return undefined;
  const description = readLabel(r.description, 300) ?? "";
  return { id: r.id, name, description, transport };
}

export function readMcpState(raw: unknown): McpState {
  const r = record(raw) ?? {};
  const owners: McpEntry[] = [];
  for (const item of Array.isArray(r.owners) ? r.owners : []) {
    const got = readOwner(item);
    if (got && !owners.some((o) => o.id === got.id)) owners.push(got);
  }
  const servers: Record<string, ServerSetting> = {};
  for (const [id, v] of Object.entries(record(r.servers) ?? {})) {
    const got = readServerSetting(v);
    if (got && SERVER_ID.test(id)) servers[id] = got;
  }
  const mounts: Mount[] = [];
  for (const item of Array.isArray(r.mounts) ? r.mounts : []) {
    const m = record(item);
    if (
      m &&
      typeof m.token === "string" &&
      TOKEN.test(m.token) &&
      typeof m.readonly === "boolean" &&
      typeof m.at === "number"
    )
      mounts.push({
        token: m.token,
        label: readLabel(m.label, 80) ?? "",
        readonly: m.readonly,
        at: m.at,
        ...(m.role === "manager" ? { role: "manager" as const } : {}),
      });
  }
  return { owners, servers, mounts };
}

/** 密钥文件：{ 服务: { 名字: 加密后的串 } } */
export function readSecrets(
  raw: unknown,
): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const [id, v] of Object.entries(record(raw) ?? {})) {
    if (!SERVER_ID.test(id)) continue;
    const inner: Record<string, string> = {};
    for (const [k, s] of Object.entries(record(v) ?? {}))
      if (/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(k) && typeof s === "string")
        inner[k] = s;
    out[id] = inner;
  }
  return out;
}

/** 新发一个挂载：令牌随机，只认网关 */
export function newMount(
  label: string,
  readonly: boolean,
  role?: "manager",
): Mount {
  const token = randomBytes(24).toString("base64url");
  return { token, label, readonly, at: Date.now(), ...(role ? { role } : {}) };
}

/**
 * 这个挂载刚被用到（对话起进程时会来认一次自己的令牌）：挪到最后面。留哪些是按这个顺序从后往前数的，
 * 不挪的话一直在用的老对话会因为「建得早」被新对话挤掉——它的 agent 进程手里还是旧令牌，
 * 之后调 Deskmate 的工具全是 unknown mount，要等进程重起才好。没有这个令牌回原来那份
 */
export function touchMount(all: Mount[], token: string): Mount[] {
  const i = all.findIndex((m) => m.token === token);
  if (i < 0 || i === all.length - 1) return all;
  const hit = all[i];
  return hit ? [...all.slice(0, i), ...all.slice(i + 1), hit] : all;
}

/** 对话的挂载只留最近用过的 max 个；管理者的挂载不跟着被挤掉（主人发的，撤了才没，adr-036） */
export function keepMounts(all: Mount[], max: number): Mount[] {
  const others = new Set(all.filter((m) => m.role !== "manager").slice(-max));
  return all.filter((m) => m.role === "manager" || others.has(m));
}
