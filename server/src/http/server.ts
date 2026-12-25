import { randomBytes } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { fail, ok } from "../contract/api/envelope.ts";
import {
  ApiError,
  ERRORS,
  type ErrorDef,
  httpStatus,
} from "../contract/api/errors.ts";
import { formatSse } from "../contract/api/events.ts";
import { ROUTES } from "../contract/api/routes.ts";
import { MAX_FILE_BYTES } from "../contract/chat/attachments.ts";
import type { PortPlan } from "../store/runtime-mode.ts";
import { attachEventSocket } from "./event-socket.ts";
import type { EventHub } from "./events-hub.ts";
import type { Router } from "./router.ts";
import { serveWeb } from "./web-files.ts";

/**
 * 本机的 HTTP 服务（docs/rules/15-api.md、adr-008）：只听 127.0.0.1，要令牌，查 Host，不回 CORS 头。
 * 请求体是 JSON，上限 1 MB；回复一律是信封；推送走 /api/v1/events/stream（SSE）。
 */

export const BODY_LIMIT = 1024 * 1024;
/** 原始字节的请求体（附件上传，adr-033）：和一个附件的上限一致 */
export const RAW_LIMIT = MAX_FILE_BYTES;
const MAX_STREAMS = 8;
/** 一条 SSE 最多攒多少没发出去的字节（和 WebSocket 那条同一个数，event-socket.ts） */
export const STREAM_BACKLOG = 4 * 1024 ** 2;

export interface ApiServerOptions {
  token: string;
  router: Router;
  events: EventHub;
  /** 心跳间隔，测试里调短 */
  pingMs?: number;
  /**
   * MCP 网关（adr-016 §4）：/mcp/<挂载令牌> 交给它。它认自己发的挂载令牌，不认 app 的令牌，
   * 所以放在查 app 令牌之前；Host 照样要查
   */
  mcp?(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    pathname: string,
  ): Promise<void>;
  /**
   * 把编好的界面发给浏览器（adr-024 §4）：给了才发，并让推送认同源的页面。
   * 正式的客户端不给——谁能从浏览器进来还没定
   */
  web?: { dir: string };
  /**
   * 插件页面的文件（插件 2.0）：/plugins/<id>/… 和 /__deskmate/sdk.js，不要令牌（adr-030 补记）。
   * 不归它管的回 undefined
   */
  plugins?(pathname: string): Promise<Response | undefined>;
  /** 局域网部署（product.md 第 135 条）：Host 也认 IP、*.local 这些局域网里的名字；令牌照样要 */
  lan?: boolean;
  log?(line: string): void;
}

async function sendResponse(
  res: http.ServerResponse,
  r: Response,
): Promise<void> {
  const body = Buffer.from(await r.arrayBuffer());
  res.writeHead(r.status, {
    ...Object.fromEntries(r.headers),
    "content-length": body.byteLength,
  });
  res.end(body);
}

export const newToken = () => randomBytes(24).toString("base64url");
const newTraceId = () => randomBytes(6).toString("base64url");

function send(res: http.ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
    "Cache-Control": "no-store",
  });
  res.end(text);
}

function sendError(
  res: http.ServerResponse,
  error: ErrorDef,
  params: Record<string, string | number>,
  traceId: string,
) {
  send(res, httpStatus(error.code), fail(error, params, traceId));
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/**
 * 查 Host（挡 DNS 重绑定）：本机只认 127.0.0.1、localhost 加我们的端口；
 * 局域网部署再认 IP 字面量和 *.local（这些名字外网的网页借不来）
 */
export function hostAllowed(
  host: string | undefined,
  port: number,
  lan = false,
): boolean {
  if (host === `127.0.0.1:${port}` || host === `localhost:${port}`) return true;
  if (!lan || !host) return false;
  const at = host.lastIndexOf(":");
  if (at < 0 || host.slice(at + 1) !== String(port)) return false;
  const name = host.slice(0, at);
  return (
    IPV4.test(name) ||
    (name.startsWith("[") && name.endsWith("]")) ||
    /^[a-z0-9-]+\.local$/i.test(name)
  );
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return readBytes(req, BODY_LIMIT).then((b) => b.toString("utf8"));
}

function readBytes(req: http.IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers["content-length"]);
    if (Number.isFinite(declared) && declared > limit) {
      reject(new ApiError(ERRORS.tooLarge));
      req.resume();
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        reject(new ApiError(ERRORS.tooLarge));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/** 推送流：先补发（或 reset），再发一条 ping，之后实时转发、定时心跳 */
function openStream(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
  opts: ApiServerOptions,
  traceId: string,
) {
  if (opts.events.streams("sse") >= MAX_STREAMS) {
    sendError(res, ERRORS.tooManyStreams, {}, traceId);
    return;
  }
  const header = req.headers["last-event-id"];
  const lastRaw =
    (Array.isArray(header) ? header[0] : header) ??
    url.searchParams.get("since");
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-store",
    Connection: "keep-alive",
  });
  const write = (event: Parameters<typeof formatSse>[0]) => {
    if (res.destroyed) return;
    // 对面卡住不读（挂起的 deskmate events）：别让发送缓冲把内存吃光，断开，它重连会补发或重取
    if (res.writableLength > STREAM_BACKLOG) return void res.destroy();
    res.write(formatSse(event, opts.events.json(event)));
  };
  const unsubscribe = opts.events.subscribe(write, "sse");
  if (lastRaw !== null && lastRaw !== undefined && /^\d+$/.test(lastRaw)) {
    const missed = opts.events.since(Number(lastRaw));
    if (missed === "reset")
      write({
        seq: 0,
        type: "reset",
        at: new Date().toISOString(),
        payload: null,
      });
    else for (const event of missed) write(event);
  }
  write({ seq: 0, type: "ping", at: new Date().toISOString(), payload: null });
  const timer = setInterval(
    () =>
      write({
        seq: 0,
        type: "ping",
        at: new Date().toISOString(),
        payload: null,
      }),
    opts.pingMs ?? 15_000,
  );
  req.on("close", () => {
    clearInterval(timer);
    unsubscribe();
  });
}

export function createApiServer(opts: ApiServerOptions): http.Server {
  const server = http.createServer((req, res) => {
    const traceId = newTraceId();
    void handle(req, res, traceId).catch((err: unknown) => {
      opts.log?.(
        `API ${traceId} ${err instanceof Error ? err.stack : String(err)}`,
      );
      if (!res.headersSent) sendError(res, ERRORS.internal, {}, traceId);
      else res.end();
    });
  });

  // 推送的 WebSocket（窗口都走它，不占 Chromium 对同一主机的 6 条 HTTP 连接）
  attachEventSocket(server, {
    token: opts.token,
    events: opts.events,
    pingMs: opts.pingMs,
    hostAllowed: (host) =>
      hostAllowed(
        host,
        (server.address() as AddressInfo | null)?.port ?? 0,
        opts.lan,
      ),
    // 同源的页面：服务自己发出去的界面（Host 已经查过）
    originAllowed: (origin, host) =>
      opts.web !== undefined && origin === `http://${host}`,
  });

  async function handle(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    traceId: string,
  ) {
    const port = (server.address() as AddressInfo | null)?.port ?? 0;
    if (!hostAllowed(req.headers.host, port, opts.lan))
      return sendError(res, ERRORS.forbidden, {}, traceId);
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    if (opts.mcp && url.pathname.startsWith("/mcp/"))
      return opts.mcp(req, res, url.pathname);
    if (
      opts.plugins &&
      (url.pathname.startsWith("/plugins/") ||
        url.pathname.startsWith("/__deskmate/"))
    ) {
      const r = await opts.plugins(url.pathname);
      if (r) return sendResponse(res, r);
    }
    if (
      opts.web &&
      !url.pathname.startsWith("/api/") &&
      serveWeb(opts.web.dir, req, res, url.pathname)
    )
      return;
    if (req.headers.authorization !== `Bearer ${opts.token}`)
      return sendError(res, ERRORS.unauthorized, {}, traceId);
    const method = req.method ?? "GET";
    if (
      method === ROUTES.eventsStream.method &&
      url.pathname === ROUTES.eventsStream.path
    ) {
      return openStream(req, res, url, opts, traceId);
    }
    const found = opts.router.match(method, url.pathname);
    if ("error" in found) return sendError(res, found.error, {}, traceId);
    let body: unknown = null;
    let bytes: Buffer | undefined;
    try {
      if (found.raw) {
        if (method !== "GET") bytes = await readBytes(req, RAW_LIMIT);
      } else {
        const text = method === "GET" ? "" : await readBody(req);
        body = text ? JSON.parse(text) : null;
      }
    } catch (err) {
      return err instanceof ApiError
        ? sendError(res, err.def, err.params, traceId)
        : sendError(res, ERRORS.badJson, {}, traceId);
    }
    try {
      const type = req.headers["content-type"];
      const data = await found.handler({
        body,
        query: url.searchParams,
        traceId,
        ...(bytes ? { bytes } : {}),
        ...(bytes && type ? { type } : {}),
      });
      if (data instanceof Response) return sendResponse(res, data);
      send(res, 200, ok(data ?? null, traceId));
    } catch (err) {
      if (err instanceof ApiError)
        return sendError(res, err.def, err.params, traceId);
      throw err;
    }
  }

  return server;
}

/** 在指定或随机端口上开起来（默认只听 127.0.0.1），回实际端口号 */
export function listen(
  server: http.Server,
  port = 0,
  host = "127.0.0.1",
): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (err: Error) => reject(err);
    server.once("error", onError);
    server.listen(port, host, () => {
      server.off("error", onError);
      resolve((server.address() as AddressInfo).port);
    });
  });
}

/**
 * 按端口策略启动监听（product.md 第 87 条）：
 *   - exact：严格绑定指定端口（0 为系统随机端口），被占则直接报错
 *   - range：按端口段依次尝试，遇到 EADDRINUSE 自动顺延，整段被占则退回随机端口 0
 */
export async function listenPlan(
  server: http.Server,
  plan: PortPlan,
  host?: string,
): Promise<number> {
  if (plan.kind === "exact") return listen(server, plan.port, host);
  for (let port = plan.start; port <= plan.end; port++) {
    try {
      return await listen(server, port, host);
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code === "EADDRINUSE") continue;
      throw err;
    }
  }
  return listen(server, 0, host);
}
