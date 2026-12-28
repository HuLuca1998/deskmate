import { type ChildProcess, spawn } from "node:child_process";
import { record } from "../contract/chat/shape.ts";
import type { McpTransport } from "../contract/mcp.ts";
import { readyChildEnv } from "../env/child-env.ts";
import type { SupervisedChild, Supervisor } from "../supervisor/supervisor.ts";

/**
 * 内核连下游 MCP 服务的客户端（adr-016 §6）：stdio 起子进程，http 走 streamable HTTP。
 * 只用到工具：initialize、tools/list、tools/call。下游反过来发的请求（采样、提问表单、问工作目录）一律回「不支持」。
 * 协议只用这一小块，自己写（adr-016 §9 补记）。
 */

export const PROTOCOL_VERSION = "2025-06-18";
const CALL_TIMEOUT_MS = 120_000;
const START_TIMEOUT_MS = 30_000;
const STDERR_KEEP = 2000;
/** 下游一行最长多少字（一条 JSON-RPC）；超了当它坏了 */
const MAX_LINE = 4 * 1024 ** 2;

export interface DownstreamTool {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** 下游自己报的标注：只用来显示，不当真（adr-016 §5） */
  readOnly?: boolean;
}

export interface ToolResult {
  content: unknown[];
  isError?: boolean;
  structuredContent?: unknown;
  /** 插件交来的视图数据（adr-028 §7）：网关记给界面后摘掉，不交给 agent；下游服务给的不收 */
  view?: unknown;
}

interface Rpc {
  jsonrpc: "2.0";
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string };
}

/** 下游给的工具清单当 unknown 查：名字、说明、参数的 schema 对才收 */
export function readTools(raw: unknown): DownstreamTool[] {
  const list = record(raw)?.tools;
  if (!Array.isArray(list)) return [];
  const out: DownstreamTool[] = [];
  for (const item of list.slice(0, 200)) {
    const t = record(item);
    if (!t || typeof t.name !== "string" || !/^[\w.-]{1,128}$/.test(t.name))
      continue;
    const schema = record(t.inputSchema) ?? { type: "object" };
    const ann = record(t.annotations);
    out.push({
      name: t.name,
      ...(typeof t.title === "string" ? { title: t.title.slice(0, 80) } : {}),
      description:
        typeof t.description === "string" ? t.description.slice(0, 2000) : "",
      inputSchema: schema,
      ...(ann?.readOnlyHint === true ? { readOnly: true } : {}),
    });
  }
  return out;
}

export function readToolResult(raw: unknown): ToolResult {
  const r = record(raw);
  return {
    content: Array.isArray(r?.content) ? r.content : [],
    ...(r?.isError === true ? { isError: true } : {}),
    ...(r && "structuredContent" in r
      ? { structuredContent: r.structuredContent }
      : {}),
  };
}

export class Downstream {
  private readonly transport: McpTransport;
  private readonly onExit: (reason: string) => void;
  private readonly options: { id: string; supervisor?: Supervisor } | undefined;
  private proc: ChildProcess | undefined;
  private child: SupervisedChild | undefined;
  private buffer = "";
  private stderr = "";
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { resolve(v: unknown): void; reject(e: Error): void }
  >();
  private session: string | undefined;
  private closed = false;

  constructor(
    transport: McpTransport,
    onExit: (reason: string) => void,
    options?: { id: string; supervisor?: Supervisor },
  ) {
    this.transport = transport;
    this.onExit = onExit;
    this.options = options;
  }

  /** 连上并握手；失败抛错：进程退了的，错误是 stderr 的最后几行；进程还活着的（超时、对面回错误）是那条错误本身 */
  async start(): Promise<void> {
    if (this.transport.kind === "stdio") {
      // 启动时主人的环境还在读：等它读完，npx、uvx 才找得到（adr-018 §1）
      const env = await readyChildEnv();
      if (this.closed) throw new Error("closed");
      this.spawn(this.transport, env);
    }
    await this.request(
      "initialize",
      {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "deskmate", version: "1" },
      },
      START_TIMEOUT_MS,
    );
    await this.notify("notifications/initialized");
  }

  async listTools(): Promise<DownstreamTool[]> {
    const all: DownstreamTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const r = record(
        await this.request("tools/list", cursor ? { cursor } : {}),
      );
      all.push(...readTools(r));
      cursor = typeof r?.nextCursor === "string" ? r.nextCursor : undefined;
      if (!cursor) break;
    }
    return all;
  }

  async callTool(name: string, args: unknown): Promise<ToolResult> {
    return readToolResult(
      await this.request("tools/call", { name, arguments: args ?? {} }),
    );
  }

  close(): void {
    this.closed = true;
    for (const p of this.pending.values()) p.reject(new Error("closed"));
    this.pending.clear();
    if (this.child) void this.child.stop();
    else this.proc?.kill();
    this.child = undefined;
    this.proc = undefined;
  }

  /** stderr 的最后一点：出错时给主人看原因 */
  lastError(): string {
    return this.stderr.trim().split("\n").slice(-4).join("\n");
  }

  private spawn(
    t: Extract<McpTransport, { kind: "stdio" }>,
    env: Record<string, string>,
  ): void {
    // 直接起，不包 shell：环境是启动时读到的主人的完整环境，PATH 里有 nvm、Homebrew（adr-018）
    const childEnv = { ...env, ...t.env };
    this.child = this.options?.supervisor?.spawn({
      key: `mcp:${this.options.id}`,
      kind: "mcp",
      command: t.command,
      args: t.args,
      env: childEnv,
    });
    const proc =
      this.child?.proc ??
      spawn(t.command, t.args, {
        env: childEnv,
        stdio: ["pipe", "pipe", "pipe"],
      });
    this.proc = proc;
    proc.stdout?.setEncoding("utf8");
    proc.stdout?.on("data", (chunk: string) => {
      this.buffer += chunk;
      // 下游一直不换行：别让它把内存吃光
      if (this.buffer.length > MAX_LINE) return this.gone("line too long");
      let nl = this.buffer.indexOf("\n");
      while (nl >= 0) {
        const line = this.buffer.slice(0, nl).trim();
        this.buffer = this.buffer.slice(nl + 1);
        if (line) this.receive(line);
        nl = this.buffer.indexOf("\n");
      }
    });
    proc.stderr?.setEncoding("utf8");
    proc.stderr?.on("data", (chunk: string) => {
      this.stderr = (this.stderr + chunk).slice(-STDERR_KEEP);
    });
    // 子进程刚死、exit 还没到时往 stdin 写会冒 EPIPE：接住，不然是主进程的未捕获异常
    // stdin 写不进去（EPIPE）：对面已经把这头关了，当它退了
    proc.stdin?.on("error", (err) => this.gone(err.message, true));
    proc.on("error", (err) => this.gone(err.message, true));
    proc.on("exit", (code, signal) =>
      this.gone(`exit ${code ?? signal ?? ""}`.trim(), true),
    );
  }

  /**
   * 这条连接不能用了。exited：进程已经不在了（退了、没起来）——stderr 最后几行就是原因，没有才说 reason；
   * 进程还活着时（一行太长、HTTP 会话过期）原因是 reason，stderr 最后几行附在后面
   */
  private gone(reason: string, exited = false): void {
    if (this.closed) return;
    this.closed = true;
    const tail = this.lastError();
    const detail = exited
      ? tail || reason
      : tail
        ? `${reason}\n${tail}`
        : reason;
    for (const p of this.pending.values()) p.reject(new Error(detail));
    this.pending.clear();
    this.onExit(detail);
  }

  private receive(line: string): void {
    let msg: unknown;
    try {
      msg = JSON.parse(line);
    } catch {
      return; // 不是 JSON 的行：有的服务往 stdout 打日志，丢掉
    }
    // 合法的 JSON 也可能不是对象（null、数字、数组）：照样丢掉，不然下面读字段就是主进程的未捕获异常
    if (!record(msg)) return;
    this.handle(msg as Rpc);
  }

  private handle(msg: Rpc): void {
    if (msg.method && msg.id !== undefined) {
      // 下游反过来问我们：第一版一律不接（adr-016 §6）
      void this.send({
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32601, message: "not supported by Deskmate" },
      });
      return;
    }
    if (typeof msg.id !== "number") return;
    const p = this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    if (msg.error) p.reject(new Error(String(msg.error.message).slice(0, 300)));
    else p.resolve(msg.result);
  }

  private request(
    method: string,
    params: unknown,
    timeoutMs = CALL_TIMEOUT_MS,
  ): Promise<unknown> {
    if (this.closed) return Promise.reject(new Error("closed"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`timeout: ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.send({ jsonrpc: "2.0", id, method, params }).catch((err: Error) => {
        this.pending.get(id)?.reject(err);
        this.pending.delete(id);
      });
    });
  }

  private notify(method: string): Promise<void> {
    return this.send({ jsonrpc: "2.0", method });
  }

  private async send(msg: Rpc): Promise<void> {
    if (this.transport.kind === "stdio") {
      this.proc?.stdin?.write(`${JSON.stringify(msg)}\n`);
      return;
    }
    await this.post(this.transport, msg);
  }

  /** streamable HTTP：POST 一条，回的是 JSON 或一段 SSE */
  private async post(
    t: Extract<McpTransport, { kind: "http" }>,
    msg: Rpc,
  ): Promise<void> {
    const sentWith = this.session;
    const res = await fetch(t.url, {
      method: "POST",
      headers: {
        ...t.headers,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": PROTOCOL_VERSION,
        ...(this.session ? { "mcp-session-id": this.session } : {}),
      },
      body: JSON.stringify(msg),
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    }).catch((err: unknown) => {
      throw new Error(describeFetchError(err));
    });
    const sid = res.headers.get("mcp-session-id");
    if (sid) this.session = sid;
    if (res.status === 401 || res.status === 403)
      throw new Error("err.mcp.unauthorized");
    // 带着会话号却回 404：对面重启过、会话过期了（规范要客户端重新握手）。当成掉线交给上面按退避重连，
    // 不然状态一直是「就绪」、agent 每次调都失败，要主人自己想到去点重启
    if (res.status === 404 && sentWith) {
      this.gone("err.mcp.sessionExpired");
      throw new Error("err.mcp.sessionExpired");
    }
    if (!res.ok && res.status !== 202)
      throw new Error(`HTTP ${res.status} ${res.statusText}`.trim());
    const type = res.headers.get("content-type") ?? "";
    if (type.includes("text/event-stream")) {
      for (const data of parseSseData(await res.text())) this.receive(data);
    } else if (type.includes("json")) {
      const body: unknown = await res.json().catch(() => null);
      for (const m of Array.isArray(body) ? body : [body])
        if (record(m)) this.handle(m as Rpc);
    }
  }
}

const UNREACHABLE = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
]);

/**
 * fetch 失败时只说「fetch failed」，原因在 cause 里。常见的几种换成词条键（界面按 messages: 翻），
 * 别的保留原文并带上底层错误码。
 */
export function describeFetchError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  if (err.name === "TimeoutError" || err.name === "AbortError")
    return "err.mcp.timeout";
  const cause = err.cause as { code?: unknown; message?: unknown } | undefined;
  const code = typeof cause?.code === "string" ? cause.code : undefined;
  if (code && UNREACHABLE.has(code)) return "err.mcp.unreachable";
  const detail =
    code ?? (typeof cause?.message === "string" ? cause.message : "");
  return detail ? `${err.message}: ${detail}` : err.message;
}

/** 一段 SSE 里每条消息的 data */
export function parseSseData(text: string): string[] {
  return text
    .replace(/\r\n/g, "\n")
    .split("\n\n")
    .map((part) =>
      part
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trimStart())
        .join("\n"),
    )
    .filter(Boolean);
}
