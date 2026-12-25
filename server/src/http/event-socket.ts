import type http from "node:http";
import type { Duplex } from "node:stream";
import type { ServerEvent } from "../contract/api/events.ts";
import { ROUTES } from "../contract/api/routes.ts";
import type { EventHub } from "./events-hub.ts";
import {
  acceptKey,
  decodeFrames,
  encodeFrame,
  encodeText,
  OP,
} from "./websocket.ts";

/** 一个 app 同时开着的推送连接最多多少条：窗口（客户端、岛、舞台、影子层、组件库、固定的小窗、桌面卡片）加命令行 */
export const MAX_SOCKETS = 32;
/** 一条连接最多攒多少没发出去的字节 */
const MAX_BACKLOG = 4 * 1024 ** 2;
/** 子协议：客户端发 ["deskmate", <令牌>]，应答选 "deskmate"。令牌放这里而不是查询串：不进日志、不进地址栏 */
export const SUBPROTOCOL = "deskmate";

const now = () => new Date().toISOString();

/**
 * 推送的 WebSocket（GET /api/v1/events/socket，docs/rules/15-api.md §6、adr-008 补记）。
 * 鉴权和 HTTP 接口一样严：Host 必须是本机；带了 Origin 的只认 app 自己的页面（file://，
 * 或服务自己发出去的同源界面，adr-024 §4）；令牌在子协议里。
 * 连上先补发（?since=，补不上发 reset），再发 ping，之后实时转发、定时 ping；客户端的 ping 回 pong，close 回 close。
 */
export function attachEventSocket(
  server: http.Server,
  opts: {
    token: string;
    events: EventHub;
    pingMs?: number;
    hostAllowed(host: string | undefined): boolean;
    /** file:// 之外还认哪个来源；不给就只认 file:// */
    originAllowed?(origin: string, host: string | undefined): boolean;
  },
): void {
  server.on(
    "upgrade",
    (req: http.IncomingMessage, socket: Duplex, head: Buffer) => {
      const refuse = (status: string) => {
        socket.end(
          `HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
        );
      };
      // 地址解析排在所有检查前面，而且这里没有 handle() 那层兜底：任何网页开一个 ws://127.0.0.1:<端口>// 这样解析不了的地址，
      // 抛出来就是主进程的未捕获异常（serve.ts 下等于把服务关掉）
      let url: URL;
      try {
        url = new URL(req.url ?? "/", "http://127.0.0.1");
      } catch {
        return refuse("400 Bad Request");
      }
      if (url.pathname !== ROUTES.eventsSocket.path)
        return refuse("404 Not Found");
      if (!opts.hostAllowed(req.headers.host)) return refuse("403 Forbidden");
      const origin = req.headers.origin;
      if (
        origin !== undefined &&
        origin !== "file://" &&
        !opts.originAllowed?.(origin, req.headers.host)
      )
        return refuse("403 Forbidden");
      const protocols = String(req.headers["sec-websocket-protocol"] ?? "")
        .split(",")
        .map((p) => p.trim());
      if (protocols[0] !== SUBPROTOCOL || protocols[1] !== opts.token)
        return refuse("401 Unauthorized");
      const key = req.headers["sec-websocket-key"];
      if (
        typeof key !== "string" ||
        String(req.headers.upgrade).toLowerCase() !== "websocket"
      ) {
        return refuse("400 Bad Request");
      }
      if (opts.events.streams("ws") >= MAX_SOCKETS)
        return refuse("429 Too Many Requests");

      socket.write(
        [
          "HTTP/1.1 101 Switching Protocols",
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Accept: ${acceptKey(key)}`,
          `Sec-WebSocket-Protocol: ${SUBPROTOCOL}`,
          "",
          "",
        ].join("\r\n"),
      );
      const send = (event: ServerEvent) => {
        if (socket.destroyed) return;
        // 对面的页面卡死了、一直不读：别让发送缓冲把主进程的内存吃光，断开，它恢复后重连会补发或重取
        if (socket.writableLength > MAX_BACKLOG) return void socket.destroy();
        socket.write(encodeText(opts.events.json(event)));
      };
      const unsubscribe = opts.events.subscribe(send, "ws");
      const since = url.searchParams.get("since");
      if (since !== null && /^\d+$/.test(since)) {
        const missed = opts.events.since(Number(since));
        if (missed === "reset")
          send({ seq: 0, type: "reset", at: now(), payload: null });
        else for (const event of missed) send(event);
      }
      send({ seq: 0, type: "ping", at: now(), payload: null });
      const timer = setInterval(
        () => send({ seq: 0, type: "ping", at: now(), payload: null }),
        opts.pingMs ?? 15_000,
      );

      let buffer = head.length > 0 ? Buffer.from(head) : Buffer.alloc(0);
      const close = () => {
        clearInterval(timer);
        unsubscribe();
      };
      const read = (chunk?: Buffer) => {
        if (chunk) buffer = Buffer.concat([buffer, chunk]);
        const got = decodeFrames(buffer);
        if (got === "bad") {
          socket.destroy();
          return;
        }
        buffer = Buffer.from(got.rest);
        for (const frame of got.frames) {
          if (frame.opcode === OP.ping)
            socket.write(encodeFrame(OP.pong, frame.payload));
          if (frame.opcode === OP.close) {
            socket.end(encodeFrame(OP.close, frame.payload.subarray(0, 2)));
            return;
          }
        }
      };
      socket.on("data", read);
      socket.on("close", close);
      socket.on("error", () => socket.destroy());
      if (buffer.length > 0) read();
    },
  );
}
