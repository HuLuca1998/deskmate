import { randomUUID } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { DiscordActivity, DiscordUser } from "../../contract/discord.ts";

/**
 * 纯 Node 实现的 Discord RPC IPC v1 客户端（零外部依赖，docs/adr-012-Discord正在收听.md）：
 * 8 字节小端头 [op: u32, len: u32] + UTF-8 JSON 正文。
 */

export const OP_HANDSHAKE = 0;
export const OP_FRAME = 1;
export const OP_CLOSE = 2;
export const OP_PING = 3;
export const OP_PONG = 4;

export function encodeFrame(op: number, payload: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  const out = Buffer.allocUnsafe(8 + body.length);
  out.writeUInt32LE(op, 0);
  out.writeUInt32LE(body.length, 4);
  body.copy(out, 8);
  return out;
}

export interface DecodedFrame {
  op: number;
  data: unknown;
}

/** 从分片字节流里逐帧解出 Discord IPC 帧 */
export class FrameDecoder {
  private buf: Buffer = Buffer.alloc(0);

  push(chunk: Buffer): DecodedFrame[] {
    this.buf = this.buf.length > 0 ? Buffer.concat([this.buf, chunk]) : chunk;
    const frames: DecodedFrame[] = [];
    while (this.buf.length >= 8) {
      const op = this.buf.readUInt32LE(0);
      const len = this.buf.readUInt32LE(4);
      // 防止坏帧撑爆内存
      if (len > 2 * 1024 * 1024) {
        this.buf = Buffer.alloc(0);
        break;
      }
      if (this.buf.length < 8 + len) break;
      const slice = this.buf.subarray(8, 8 + len).toString("utf8");
      this.buf = this.buf.subarray(8 + len);
      try {
        frames.push({ op, data: JSON.parse(slice) as unknown });
      } catch {
        // 丢弃坏 JSON 帧
      }
    }
    return frames;
  }
}

export interface DiscordTransport {
  readonly clientId: string;
  readonly connected: boolean;
  readonly user: DiscordUser | null;
  connect(
    clientId: string,
    onReady: (user: DiscordUser | null) => void,
    onClose: () => void,
  ): void;
  setActivity(activity: DiscordActivity | null): void;
  close(): void;
}

function socketCandidates(): string[] {
  const dirs = [
    ...new Set(
      [
        process.env.XDG_RUNTIME_DIR,
        process.env.TMPDIR,
        os.tmpdir(),
        "/tmp",
      ].filter((d): d is string => Boolean(d)),
    ),
  ];
  const out: string[] = [];
  for (const dir of dirs) {
    for (let i = 0; i < 10; i++) {
      const p = path.join(dir, `discord-ipc-${i}`);
      try {
        if (fs.existsSync(p)) out.push(p);
      } catch {
        // 忽略无权访问的路径
      }
    }
  }
  return out;
}

function parseReadyUser(raw: unknown): DiscordUser | null {
  if (typeof raw !== "object" || raw === null) return null;
  const msg = raw as Record<string, unknown>;
  if (msg.evt !== "READY") return null;
  const data = msg.data as Record<string, unknown> | undefined;
  const u = data?.user as Record<string, unknown> | undefined;
  if (!u || typeof u.id !== "string" || typeof u.username !== "string")
    return null;
  const displayName =
    typeof u.global_name === "string" && u.global_name.trim()
      ? u.global_name.trim()
      : u.username;
  const avatar =
    typeof u.avatar === "string" && /^[a-zA-Z0-9_-]{4,64}$/.test(u.avatar)
      ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=128`
      : undefined;
  return {
    id: u.id,
    username: u.username,
    displayName,
    ...(avatar ? { avatarUrl: avatar } : {}),
  };
}

/** 真实的本机 Discord Unix 域套接字连接 */
export class DiscordIpc implements DiscordTransport {
  clientId = "";
  connected = false;
  user: DiscordUser | null = null;
  private socket: net.Socket | undefined;
  private generation = 0;

  connect(
    clientId: string,
    onReady: (user: DiscordUser | null) => void,
    onClose: () => void,
  ): void {
    this.close();
    const gen = ++this.generation;
    this.clientId = clientId;
    const paths = socketCandidates();
    if (paths.length === 0) {
      queueMicrotask(() => {
        if (this.generation === gen) onClose();
      });
      return;
    }
    this.tryIndex(paths, 0, gen, clientId, onReady, onClose);
  }

  private tryIndex(
    paths: string[],
    index: number,
    gen: number,
    clientId: string,
    onReady: (user: DiscordUser | null) => void,
    onClose: () => void,
  ): void {
    if (this.generation !== gen) return;
    const target = paths[index];
    if (!target) {
      onClose();
      return;
    }
    const sock = net.createConnection(target);
    this.socket = sock;
    const decoder = new FrameDecoder();
    let handshaken = false;
    let settled = false;
    const timer = setTimeout(() => {
      if (!handshaken) sock.destroy();
    }, 3_000);

    const failOrClose = () => {
      clearTimeout(timer);
      if (this.generation !== gen || settled) return;
      settled = true;
      if (this.socket === sock) this.socket = undefined;
      if (!handshaken) {
        this.tryIndex(paths, index + 1, gen, clientId, onReady, onClose);
        return;
      }
      this.connected = false;
      this.user = null;
      onClose();
    };

    sock.on("connect", () => {
      sock.write(encodeFrame(OP_HANDSHAKE, { v: 1, client_id: clientId }));
    });
    sock.on("data", (chunk: Buffer) => {
      if (this.generation !== gen) return;
      for (const frame of decoder.push(chunk)) {
        if (frame.op === OP_PING) {
          sock.write(encodeFrame(OP_PONG, frame.data));
          continue;
        }
        if (frame.op === OP_CLOSE) {
          sock.destroy();
          return;
        }
        if (frame.op === OP_FRAME && !handshaken) {
          const parsed = parseReadyUser(frame.data);
          if (parsed !== null) {
            handshaken = true;
            clearTimeout(timer);
            this.connected = true;
            this.user = parsed;
            onReady(parsed);
          }
        }
      }
    });
    sock.on("error", failOrClose);
    sock.on("close", failOrClose);
  }

  setActivity(activity: DiscordActivity | null): void {
    if (!this.socket || !this.connected || this.socket.destroyed) return;
    const frame = encodeFrame(OP_FRAME, {
      cmd: "SET_ACTIVITY",
      args: {
        pid: process.pid,
        activity: activity ?? undefined,
      },
      nonce: randomUUID(),
    });
    this.socket.write(frame);
  }

  close(): void {
    this.generation++;
    const sock = this.socket;
    this.socket = undefined;
    this.connected = false;
    this.user = null;
    if (sock && !sock.destroyed) {
      sock.removeAllListeners();
      sock.destroy();
    }
  }
}
