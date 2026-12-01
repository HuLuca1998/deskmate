import assert from "node:assert/strict";
import { test } from "node:test";
import {
  acceptKey,
  decodeFrames,
  encodeFrame,
  encodeText,
  MAX_CLIENT_FRAME,
  OP,
} from "./websocket.ts";

/** 照客户端的样子打一帧：带掩码 */
function clientFrame(
  opcode: number,
  payload: Buffer,
  mask = Buffer.from([1, 2, 3, 4]),
): Buffer {
  const len = payload.length;
  const head =
    len < 126
      ? Buffer.from([0x80 | opcode, 0x80 | len])
      : Buffer.from([0x80 | opcode, 0x80 | 126, len >> 8, len & 0xff]);
  const body = Buffer.from(payload.map((b, i) => b ^ (mask[i % 4] as number)));
  return Buffer.concat([head, mask, body]);
}

test("握手的应答：RFC 6455 里的例子", () => {
  assert.equal(
    acceptKey("dGhlIHNhbXBsZSBub25jZQ=="),
    "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=",
  );
});

test("服务端的文本帧：短的、中等的、长的长度都写对", () => {
  assert.deepEqual([...encodeText("hi")], [0x81, 2, 0x68, 0x69]);
  const mid = encodeText("x".repeat(300));
  assert.deepEqual([...mid.subarray(0, 4)], [0x81, 126, 1, 44]);
  assert.equal(mid.length, 4 + 300);
  const big = encodeFrame(OP.text, Buffer.alloc(70_000));
  assert.equal(big[1], 127);
  assert.equal(big.readBigUInt64BE(2), 70_000n);
});

test("收客户端的帧：去掉掩码；半截的留着等下一块；没掩码、分片、太大的算不守规矩", () => {
  const two = Buffer.concat([
    clientFrame(OP.ping, Buffer.from("a")),
    clientFrame(OP.close, Buffer.from([3, 232])),
  ]);
  const got = decodeFrames(two);
  assert.notEqual(got, "bad");
  if (got === "bad") return;
  assert.deepEqual(
    got.frames.map((f) => [f.opcode, [...f.payload]]),
    [
      [OP.ping, [0x61]],
      [OP.close, [3, 232]],
    ],
  );
  const half = clientFrame(OP.text, Buffer.from("hello world"));
  const partial = decodeFrames(half.subarray(0, 7));
  assert.ok(
    partial !== "bad" &&
      partial.frames.length === 0 &&
      partial.rest.length === 7,
  );
  assert.equal(
    decodeFrames(Buffer.from([0x81, 0x02, 0x68, 0x69])),
    "bad",
    "没带掩码",
  );
  assert.equal(
    decodeFrames(Buffer.from([0x01, 0x80, 0, 0, 0, 0])),
    "bad",
    "分片",
  );
  assert.equal(
    decodeFrames(clientFrame(OP.text, Buffer.alloc(MAX_CLIENT_FRAME + 1))),
    "bad",
    "太大",
  );
});
