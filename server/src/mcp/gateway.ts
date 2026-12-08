import type http from "node:http";
import type { McpService } from "../modules/mcp/service.ts";
import { PROTOCOL_VERSION } from "./downstream.ts";

/**
 * 内核的 MCP 网关（adr-016 §4）：每个 ACP 会话只挂这一个。走 streamable HTTP：
 * POST /mcp/<令牌> 收 JSON-RPC、回 JSON；GET 开一条 SSE，工具清单变了推 list_changed；DELETE 什么都不做。
 * 令牌是给这个会话发的挂载，不是 app 的令牌（adr-016 §4）。Host 的检查在外层 server.ts 做过了。
 */

export const MCP_PREFIX = "/mcp/";
const BODY_LIMIT = 4 * 1024 * 1024;
const SUPPORTED = ["2025-06-18", "2025-03-26", "2024-11-05"];

interface Rpc {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function reply(res: http.ServerResponse, status: number, body?: unknown): void {
  const text = body === undefined ? "" : JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
    "Cache-Control": "no-store",
  });
  res.end(text);
}

const rpcError = (id: unknown, code: number, message: string) => ({
  jsonrpc: "2.0",
  id: id ?? null,
  error: { code, message },
});

function readBody(req: http.IncomingMessage): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > BODY_LIMIT) {
        resolve(undefined);
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/** 一条请求的回答；通知回 undefined */
async function answer(
  msg: Rpc,
  mcp: McpService,
  token: string,
  version: string,
): Promise<unknown> {
  const isRequest = msg.id !== undefined && msg.id !== null;
  if (typeof msg.method !== "string")
    return isRequest ? rpcError(msg.id, -32600, "invalid request") : undefined;
  if (!isRequest) return undefined; // notifications/initialized 之类
  // 每次现查：挂载被收回了就不认
  const mount = mcp.mountOf(token);
  if (!mount) return rpcError(msg.id, -32001, "mount revoked");
  const params = record(msg.params) ?? {};
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id: msg.id, result });
  switch (msg.method) {
    case "initialize": {
      const asked =
        typeof params.protocolVersion === "string"
          ? params.protocolVersion
          : "";
      return ok({
        protocolVersion: SUPPORTED.includes(asked) ? asked : PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: true } },
        serverInfo: { name: "deskmate", title: "Deskmate", version },
        instructions:
          "Tools from the Deskmate app on this computer: its plugins and MCP servers the owner enabled.",
      });
    }
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: await mcp.listFor(mount) });
    case "tools/call": {
      if (typeof params.name !== "string")
        return rpcError(msg.id, -32602, "missing tool name");
      if (params.arguments !== undefined && !record(params.arguments))
        return rpcError(msg.id, -32602, "arguments must be an object");
      return ok(await mcp.callFor(mount, params.name, params.arguments ?? {}));
    }
  }
  return rpcError(msg.id, -32601, `method not found: ${msg.method}`);
}

/** 工具清单变了就推一条 list_changed；连接断了就收掉 */
function openStream(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  mcp: McpService,
): void {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-store",
    Connection: "keep-alive",
  });
  res.write(": open\n\n");
  let timer: NodeJS.Timeout | undefined;
  const stop = mcp.onToolsChanged(() => {
    // 开关连着拨几下只推一次
    clearTimeout(timer);
    timer = setTimeout(() => {
      res.write(
        `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/tools/list_changed" })}\n\n`,
      );
    }, 300);
  });
  const ping = setInterval(() => res.write(": ping\n\n"), 20_000);
  req.on("close", () => {
    stop();
    clearTimeout(timer);
    clearInterval(ping);
  });
}

export async function handleMcpHttp(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  mcp: McpService,
  version: string,
): Promise<void> {
  const token = pathname.slice(MCP_PREFIX.length);
  if (!mcp.mountOf(token))
    return reply(res, 404, rpcError(null, -32001, "unknown mount"));
  if (req.method === "GET") return openStream(req, res, mcp);
  if (req.method === "DELETE") return reply(res, 200);
  if (req.method !== "POST") return reply(res, 405);
  const text = await readBody(req);
  if (text === undefined)
    return reply(res, 413, rpcError(null, -32600, "too large"));
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return reply(res, 400, rpcError(null, -32700, "parse error"));
  }
  const batch = Array.isArray(parsed);
  const msgs = (batch ? (parsed as unknown[]) : [parsed]).map(
    (m) => record(m) ?? {},
  );
  const out: unknown[] = [];
  for (const m of msgs) {
    const a = await answer(m, mcp, token, version);
    if (a !== undefined) out.push(a);
  }
  if (out.length === 0) return reply(res, 202);
  reply(res, 200, batch ? out : out[0]);
}
