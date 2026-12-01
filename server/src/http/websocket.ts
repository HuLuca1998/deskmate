import { createHash } from "node:crypto";

/**
 * 推送走 WebSocket 时用到的那一点协议（RFC 6455）：握手的应答、服务端发的文本帧、收客户端的帧。
 * 只用得到「服务端往外推、客户端偶尔回 ping/close」这一小块，不引依赖（adr-008 补记）。
 * 为什么不用 SSE 了：Chromium 对同一主机最多开 6 条 HTTP 连接，每个窗口挂一条推送流，
 * 开到第 6 个窗口（组件库、固定的小窗……）普通请求就排不上队，整个 app 卡住（2026-12-01 审查实测）。
 * WebSocket 不占那 6 条。
 */

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

/** 握手：客户端给的 Sec-WebSocket-Key → 应答里的 Sec-WebSocket-Accept */
export function acceptKey(key: string): string {
  return createHash("sha1")
    .update(key + GUID)
    .digest("base64");
}

export const OP = { text: 0x1, close: 0x8, ping: 0x9, pong: 0xa } as const;

/** 服务端发的一帧（不加掩码，FIN=1） */
export function encodeFrame(
  opcode: number,
  payload: Buffer = Buffer.alloc(0),
): Buffer {
  const len = payload.length;
  let head: Buffer;
  if (len < 126) {
    head = Buffer.from([0x80 | opcode, len]);
  } else if (len < 0x10000) {
    head = Buffer.alloc(4);
    head[0] = 0x80 | opcode;
    head[1] = 126;
    head.writeUInt16BE(len, 2);
  } else {
    head = Buffer.alloc(10);
    head[0] = 0x80 | opcode;
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([head, payload]);
}

export const encodeText = (text: string) =>
  encodeFrame(OP.text, Buffer.from(text, "utf8"));

export interface Frame {
  opcode: number;
  payload: Buffer;
}

/** 客户端发来的帧上限：它只该发 ping、pong、close，用不着大 */
export const MAX_CLIENT_FRAME = 64 * 1024;

/**
 * 从收到的字节里拆出完整的帧（客户端发的帧一定带掩码，没带就是不守规矩：回 "bad"）。
 * 返回拆出来的帧和剩下不完整的那一截。分片（FIN=0）不支持，当成 "bad"。
 */
export function decodeFrames(
  buffer: Buffer,
): { frames: Frame[]; rest: Buffer } | "bad" {
  const frames: Frame[] = [];
  let at = 0;
  while (buffer.length - at >= 2) {
    const b0 = buffer[at] as number;
    const b1 = buffer[at + 1] as number;
    if ((b0 & 0x80) === 0 || (b1 & 0x80) === 0) return "bad";
    let len = b1 & 0x7f;
    let offset = at + 2;
    if (len === 126) {
      if (buffer.length < offset + 2) break;
      len = buffer.readUInt16BE(offset);
      offset += 2;
    } else if (len === 127) {
      if (buffer.length < offset + 8) break;
      const big = buffer.readBigUInt64BE(offset);
      if (big > BigInt(MAX_CLIENT_FRAME)) return "bad";
      len = Number(big);
      offset += 8;
    }
    if (len > MAX_CLIENT_FRAME) return "bad";
    if (buffer.length < offset + 4 + len) break;
    const mask = buffer.subarray(offset, offset + 4);
    const payload = Buffer.alloc(len);
    for (let i = 0; i < len; i++)
      payload[i] = (buffer[offset + 4 + i] as number) ^ (mask[i % 4] as number);
    frames.push({ opcode: b0 & 0x0f, payload });
    at = offset + 4 + len;
  }
  return { frames, rest: buffer.subarray(at) };
}
