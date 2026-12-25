/**
 * MCP 集中管理的共用约定（docs/adr-016-MCP集中管理.md）：插件清单 contributes.mcp、主人自己加的配置、
 * 接口回给界面的样子、交给 agent 的工具名。只放纯函数，server、界面、测试共用。
 * 清单和主人贴来的配置都是外来的，当 unknown 逐项检查（硬规矩 4）。
 */

import { record } from "./chat/shape.ts";
import { readLabel } from "./plugins/settings-fields.ts";

export type McpTransport =
  | {
      kind: "stdio";
      command: string;
      args: string[];
      env: Record<string, string>;
    }
  | { kind: "http"; url: string; headers: Record<string, string> };

/** 一个 MCP 服务的写法：插件清单里的一项，或主人加的一项（主人加的由 service 起 id） */
export interface McpEntry {
  id: string;
  name: string;
  description: string;
  transport: McpTransport;
  /** 插件开着就起、停了就关，不等第一个用得着的会话（adr-029 §3.1，只有插件清单里的能写） */
  keepAlive?: boolean;
}

/** 工具的影响：只看 / 改本机 / 别人会看到（adr-004 §6） */
export type ToolEffect = "read" | "local" | "outward";
/** 调用前：每次问主人 / 直接用 */
export type ToolApproval = "ask" | "auto";
export type McpStatus = "idle" | "starting" | "ready" | "error";
export type McpKind = "tools" | "stdio" | "http";

export interface McpToolView {
  name: string;
  title?: string;
  description: string;
  enabled: boolean;
  effect: ToolEffect;
  approval: ToolApproval;
  /** 插件要求永远每次问（adr-032 §3.1）：「调用前」锁在每次问 */
  locked?: boolean;
  /** 交给 agent 时的名字：<服务>__<工具> */
  exposedAs: string;
}

export interface McpServerView {
  id: string;
  name: string;
  description: string;
  source: { kind: "plugin"; plugin: string } | { kind: "owner" };
  kind: McpKind;
  /** stdio 是命令行原样，http 是网址，tools 是空串 */
  target: string;
  enabled: boolean;
  /** 整个服务的「调用前」默认值；工具可以各自改，改了的以工具的为准 */
  approval: ToolApproval;
  status: McpStatus;
  error?: string;
  /** 要主人填的密钥：只说填没填，不回值 */
  secrets: { name: string; set: boolean }[];
  tools: McpToolView[];
}

export interface McpView {
  servers: McpServerView[];
  /** 现在发出去的挂载（每个会话一个） */
  mounts: number;
}

const MAX_ARGS = 32;
const MAX_PAIRS = 32;
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const HEADER_KEY = /^[A-Za-z0-9-]{1,64}$/;
const SECRET = /\$\{secret:([A-Za-z][A-Za-z0-9_]{0,63})\}/g;
/** 有没有控制字符（换行、NUL 之类）：会被当成另一个参数或另一个头 */
const CONTROL = {
  test: (v: string): boolean =>
    [...v].some((ch) => {
      const c = ch.charCodeAt(0);
      return c < 0x20 || c === 0x7f;
    }),
};

const text = (v: unknown, max: number): string | undefined =>
  typeof v === "string" && v.length > 0 && v.length <= max && !CONTROL.test(v)
    ? v
    : undefined;

function pairs(raw: unknown, key: RegExp): Record<string, string> | undefined {
  if (raw === undefined) return {};
  const r = record(raw);
  if (!r || Object.keys(r).length > MAX_PAIRS) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(r)) {
    // 值可以是空串（有的服务靠「设了这个变量」开功能）
    if (!key.test(k) || typeof v !== "string" || v.length > 2000) return;
    if (CONTROL.test(v)) return undefined;
    out[k] = v;
  }
  return out;
}

/** http 服务的网址：只许 http、https，不许带用户名密码 */
export function readMcpUrl(raw: unknown): string | undefined {
  const s = text(raw, 500);
  if (!s) return undefined;
  try {
    // 密钥占位符 ${secret:名字} 先换成不会被编码的标记再交给 URL：路径里的花括号会被编码成 %7B，
    // 换回来之前占位符就认不出了——key 放在路径里的服务会一直收到字面量、一直 401，界面也不提示填密钥
    const held: string[] = [];
    const u = new URL(
      s.replace(
        /\$\{secret:[A-Za-z][A-Za-z0-9_]{0,63}\}/g,
        (m) => `__DM_SECRET_${held.push(m) - 1}__`,
      ),
    );
    if (!/^https?:$/.test(u.protocol) || u.username || u.password)
      return undefined;
    // 占位符只许出现在路径、查询里。写在主机名里的不收（没有这层保护之前这种写法本来就过不了 URL 的检查）：
    // 主机名会被转成小写，标记换不回来，存下去的是一个带着标记的坏地址
    if (/__dm_secret_\d+__/i.test(u.host)) return undefined;
    return u.href.replace(
      /__DM_SECRET_(\d+)__/g,
      (m, n) => held[Number(n)] ?? m,
    );
  } catch {
    return undefined;
  }
}

/** 读一份连接方式：command 和 url 二选一 */
export function readTransport(
  r: Record<string, unknown>,
): McpTransport | undefined {
  if (r.command !== undefined && r.url !== undefined) return undefined;
  if (r.command !== undefined) {
    const command = text(r.command, 300);
    if (!command || command.startsWith("-")) return undefined;
    const args: string[] = [];
    if (r.args !== undefined) {
      if (!Array.isArray(r.args) || r.args.length > MAX_ARGS) return undefined;
      for (const a of r.args) {
        if (typeof a !== "string" || a.length > 1000 || CONTROL.test(a))
          return undefined;
        args.push(a);
      }
    }
    const env = pairs(r.env, ENV_KEY);
    return env ? { kind: "stdio", command, args, env } : undefined;
  }
  const url = readMcpUrl(r.url);
  const headers = pairs(r.headers, HEADER_KEY);
  return url && headers ? { kind: "http", url, headers } : undefined;
}

/** 插件清单 contributes.mcp 的一项；id 由 readList 查过 */
export function readMcpEntry(r: Record<string, unknown>): McpEntry | undefined {
  const name = readLabel(r.name, 40);
  const description =
    r.description === undefined ? "" : readLabel(r.description, 300);
  const transport = readTransport(r);
  if (!name || description === undefined || !transport) return undefined;
  if (r.keepAlive !== undefined && typeof r.keepAlive !== "boolean")
    return undefined;
  return {
    id: r.id as string,
    name,
    description,
    transport,
    ...(r.keepAlive === true ? { keepAlive: true } : {}),
  };
}

const PLUGIN_DIR = /\$\{plugin\}/g;

/**
 * 插件清单里的 stdio 命令引用插件自己的安装目录：`${plugin}` 换成安装目录（adr-029 §3.1）。
 * 只用在插件声明的条目上；主人加的服务不换，写了也原样传。
 */
export function fillPluginDir(
  t: McpTransport,
  dir: string,
  /** 宿主给的环境（插件自己的数据、缓存目录，运行模式）：排在最后，清单写的盖不掉 */
  extraEnv: Record<string, string> = {},
): McpTransport {
  if (t.kind !== "stdio") return t;
  const fill = (v: string) => v.replace(PLUGIN_DIR, () => dir);
  return {
    ...t,
    command: fill(t.command),
    args: t.args.map(fill),
    env: {
      ...Object.fromEntries(
        Object.entries(t.env).map(([k, v]) => [k, fill(v)]),
      ),
      ...extraEnv,
    },
  };
}

/** 一份连接方式里用到的密钥占位 ${secret:名字} */
export function secretNames(t: McpTransport): string[] {
  const values =
    t.kind === "stdio"
      ? [...t.args, ...Object.values(t.env)]
      : [t.url, ...Object.values(t.headers)];
  const names = new Set<string>();
  for (const v of values)
    for (const m of v.matchAll(SECRET)) names.add(m[1] ?? "");
  names.delete("");
  return [...names];
}

/** 把占位换成真值；缺了哪个就回 undefined（不带着占位去启动） */
export function fillSecrets(
  t: McpTransport,
  get: (name: string) => string | undefined,
): McpTransport | undefined {
  let missing = false;
  const fill = (v: string) =>
    v.replace(SECRET, (_, name: string) => {
      const got = get(name);
      if (got === undefined) missing = true;
      return got ?? "";
    });
  const map = (o: Record<string, string>) =>
    Object.fromEntries(Object.entries(o).map(([k, v]) => [k, fill(v)]));
  const out: McpTransport =
    t.kind === "stdio"
      ? { ...t, args: t.args.map(fill), env: map(t.env) }
      : { ...t, url: fill(t.url), headers: map(t.headers) };
  return missing ? undefined : out;
}

/** 给主人看的「这个服务连的是什么」：命令行原样，或网址 */
export function transportTarget(t: McpTransport): string {
  if (t.kind === "http") return t.url;
  const quote = (s: string) =>
    /^[A-Za-z0-9_./:@=+-]+$/.test(s) ? s : JSON.stringify(s);
  return [t.command, ...t.args].map(quote).join(" ");
}

/** 主人加的一项（还没有 id） */
export interface OwnerServerInput {
  name: string;
  description: string;
  transport: McpTransport;
}

/** 主人在表单里填的一项 */
export function readOwnerServer(raw: unknown): OwnerServerInput | undefined {
  const r = record(raw);
  if (!r) return undefined;
  const name = readLabel(r.name, 40);
  const description =
    r.description === undefined ? "" : (readLabel(r.description, 300) ?? "");
  const transport = readTransport(r);
  return name && transport ? { name, description, transport } : undefined;
}

/**
 * 主人贴来的一段别家通用的写法：{"mcpServers": {"名字": {command, args, env} | {url, headers}}}。
 * 也认没包 mcpServers 的那一层。sse 类型的老写法不认（adr-016 只接 stdio 和 streamable HTTP）。
 */
export function readPastedConfig(
  raw: string,
): { ok: true; servers: OwnerServerInput[] } | { ok: false; bad: string[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, bad: ["json"] };
  }
  const top = record(parsed);
  const list = record(top?.mcpServers) ?? top;
  if (!list || Object.keys(list).length === 0)
    return { ok: false, bad: ["mcpServers"] };
  const servers: OwnerServerInput[] = [];
  const bad: string[] = [];
  for (const [name, value] of Object.entries(list)) {
    const r = record(value);
    const type = r?.type;
    const okType =
      type === undefined ||
      type === "stdio" ||
      type === "http" ||
      type === "streamable-http";
    const got = r && okType ? readOwnerServer({ ...r, name }) : undefined;
    if (got) servers.push(got);
    else bad.push(name.slice(0, 40));
  }
  return bad.length > 0 || servers.length > 50
    ? { ok: false, bad }
    : { ok: true, servers };
}

/** 名字里只留字母、数字、_、-，别的换成 _ */
export const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "") || "x";

/** 有的模型接口要求工具名不超过 64 个字符 */
export const MAX_TOOL_NAME = 64;

/** 交给 agent 的工具名：<服务>__<工具>；超长截断，重名加序号 */
export function exposedName(
  prefix: string,
  tool: string,
  taken: Set<string>,
): string {
  const base = `${slug(prefix)}__${slug(tool)}`.slice(0, MAX_TOOL_NAME);
  let name = base;
  for (let i = 2; taken.has(name); i++) {
    const tail = `_${i}`;
    name = `${base.slice(0, MAX_TOOL_NAME - tail.length)}${tail}`;
  }
  taken.add(name);
  return name;
}

export const readEffect = (v: unknown): ToolEffect | undefined =>
  v === "read" || v === "local" || v === "outward" ? v : undefined;
export const readApproval = (v: unknown): ToolApproval | undefined =>
  v === "ask" || v === "auto" ? v : undefined;

const STATUSES: readonly McpStatus[] = ["idle", "starting", "ready", "error"];
const KINDS: readonly McpKind[] = ["tools", "stdio", "http"];
const str = (v: unknown, max: number): string | undefined =>
  typeof v === "string" && v.length <= max ? v : undefined;

function readToolView(raw: unknown): McpToolView | undefined {
  const r = record(raw);
  const name = str(r?.name, 128);
  const description = str(r?.description, 4000);
  const effect = readEffect(r?.effect);
  const approval = readApproval(r?.approval);
  const exposedAs = str(r?.exposedAs, MAX_TOOL_NAME);
  if (
    !r ||
    !name ||
    description === undefined ||
    !effect ||
    !approval ||
    !exposedAs
  )
    return undefined;
  if (typeof r.enabled !== "boolean") return undefined;
  const title = str(r.title, 80);
  return {
    name,
    ...(title ? { title } : {}),
    description,
    enabled: r.enabled,
    effect,
    approval,
    ...(r.locked === true ? { locked: true } : {}),
    exposedAs,
  };
}

function readServerView(raw: unknown): McpServerView | undefined {
  const r = record(raw);
  if (!r) return undefined;
  const id = str(r.id, 100);
  const name = str(r.name, 40);
  const description = str(r.description, 300);
  const target = str(r.target, 4000);
  const status = STATUSES.find((s) => s === r.status);
  const kind = KINDS.find((k) => k === r.kind);
  const approval = readApproval(r.approval);
  const src = record(r.source);
  const source: McpServerView["source"] | undefined =
    src?.kind === "owner"
      ? { kind: "owner" }
      : src?.kind === "plugin" && typeof src.plugin === "string"
        ? { kind: "plugin", plugin: src.plugin }
        : undefined;
  if (
    !id ||
    !name ||
    description === undefined ||
    target === undefined ||
    !status ||
    !kind ||
    !source ||
    !approval ||
    typeof r.enabled !== "boolean" ||
    !Array.isArray(r.secrets) ||
    !Array.isArray(r.tools)
  )
    return undefined;
  const secrets = r.secrets.flatMap((s) => {
    const x = record(s);
    return x && typeof x.name === "string" && typeof x.set === "boolean"
      ? [{ name: x.name, set: x.set }]
      : [];
  });
  const error = str(r.error, 300);
  return {
    id,
    name,
    description,
    source,
    kind,
    target,
    enabled: r.enabled,
    approval,
    status,
    ...(error ? { error } : {}),
    secrets,
    tools: r.tools.flatMap((t) => {
      const got = readToolView(t);
      return got ? [got] : [];
    }),
  };
}

/** 界面收到的登记表：逐项查，坏的一项丢掉不报错（docs/rules/05-electron.md §3） */
export function readMcpView(raw: unknown): McpView | undefined {
  const r = record(raw);
  if (!r || !Array.isArray(r.servers) || typeof r.mounts !== "number")
    return undefined;
  return {
    servers: r.servers.flatMap((s) => {
      const got = readServerView(s);
      return got ? [got] : [];
    }),
    mounts: r.mounts,
  };
}

/**
 * 填好密钥的连接方式里，哪些字符串是密钥的值：拿模板（带 ${secret:名字} 的那份）和填好的那份逐项对出来。
 * 下游启动失败时常把配置打出来（「Invalid API key: sk-…」）：出错文字进界面、日志、交给 agent 之前要把这些值盖掉。
 */
export function secretValues(
  template: McpTransport,
  filled: McpTransport,
): string[] {
  const pairs: [string, string][] = [];
  const zip = (a: readonly string[], b: readonly string[]) => {
    a.forEach((v, i) => {
      pairs.push([v, b[i] ?? ""]);
    });
  };
  const maps = (a: Record<string, string>, b: Record<string, string>) => {
    for (const [k, v] of Object.entries(a)) pairs.push([v, b[k] ?? ""]);
  };
  if (template.kind === "stdio" && filled.kind === "stdio") {
    zip(template.args, filled.args);
    maps(template.env, filled.env);
  } else if (template.kind === "http" && filled.kind === "http") {
    pairs.push([template.url, filled.url]);
    maps(template.headers, filled.headers);
  }
  const out = new Set<string>();
  for (const [tpl, got] of pairs) {
    if (tpl === got || !tpl.includes("${secret:")) continue;
    // 模板里占位符之外的字照原样，占位符的位置取出来
    const parts = tpl.split(SECRET).filter((_, i) => i % 2 === 0);
    const re = new RegExp(
      `^${parts.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("([\\s\\S]*?)")}$`,
    );
    for (const v of re.exec(got)?.slice(1) ?? []) if (v.length >= 4) out.add(v);
  }
  // 长的先盖：一个密钥是另一个的前半截时不留尾巴
  return [...out].sort((a, b) => b.length - a.length);
}

/** 把文字里出现的密钥值盖成 *** */
export function scrubSecrets(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const s of secrets) out = out.split(s).join("***");
  return out;
}
