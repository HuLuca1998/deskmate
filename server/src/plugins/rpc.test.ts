import assert from "node:assert/strict";
import { test } from "node:test";
import { createPeer, MAX_LINE, readMessage } from "./rpc.ts";

/** 两端接在一起：a 写的每一行喂给 b，反过来也一样 */
function pair() {
  const bad: string[] = [];
  let a!: ReturnType<typeof createPeer>;
  let b!: ReturnType<typeof createPeer>;
  a = createPeer(
    (line) => b.feed(`${line}\n`),
    (w) => bad.push(`a ${w}`),
  );
  b = createPeer(
    (line) => a.feed(`${line}\n`),
    (w) => bad.push(`b ${w}`),
  );
  return { a, b, bad };
}

test("请求和回复：两边都能发，按 id 对上；处理函数抛错回 message", async () => {
  const { a, b } = pair();
  b.handle("add", (p) => {
    const { x, y } = p as { x: number; y: number };
    return x + y;
  });
  b.handle("boom", () => {
    throw new Error("nope");
  });
  a.handle("hello", () => "hi");
  assert.equal(await a.request("add", { x: 2, y: 3 }), 5);
  assert.equal(await b.request("hello"), "hi");
  await assert.rejects(a.request("boom"), /nope/);
  await assert.rejects(a.request("missing"), /no method missing/);
});

test("通知不等回；同一个 chunk 里多行、一行拆在两个 chunk 里都读得对", async () => {
  const got: unknown[] = [];
  const b = createPeer(() => {});
  b.handle("note", (p) => {
    got.push(p);
  });
  b.feed('{"method":"note","params":1}\n{"method":"no');
  b.feed('te","params":2}\n');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(got, [1, 2]);
});

test("对面断了：挂着的请求全部 reject；超时也 reject", {
  timeout: 2000,
}, async () => {
  const a = createPeer(() => {});
  const p = a.request("slow", undefined, 0);
  a.close("plugin exited");
  await assert.rejects(p, /plugin exited/);
  await assert.rejects(a.request("again"), /plugin exited/);
  const c = createPeer(() => {});
  await assert.rejects(c.request("slow", undefined, 20), /timed out/);
});

test("外来的行逐项检查：不是 JSON、不是对象、id 不是整数、超长行都丢掉并记一笔", () => {
  assert.equal(readMessage("not json"), undefined);
  assert.equal(readMessage("[1,2]"), undefined);
  assert.equal(readMessage('{"id":"1","result":1}'), undefined);
  assert.equal(readMessage('{"id":1.5,"result":1}'), undefined);
  assert.deepEqual(readMessage('{"id":3,"error":{"message":"x"}}'), {
    id: 3,
    error: { code: -1, message: "x" },
  });
  const bad: string[] = [];
  const b = createPeer(
    () => {},
    (w) => bad.push(w),
  );
  b.feed("garbage\n");
  b.feed("x".repeat(MAX_LINE + 1));
  assert.deepEqual(
    bad.map((w) => w.slice(0, 8)),
    ["bad line", "line too"],
  );
});

test("一行装得下 16 MB 配额的插件数据（data.get 一次回整份）", async () => {
  let a: ReturnType<typeof createPeer> | undefined;
  // 管道里的数据是一块一块到的（64 KB）：照样分块喂
  const b = createPeer(
    (line) => {
      const all = `${line}\n`;
      for (let i = 0; i < all.length; i += 65_536)
        a?.feed(all.slice(i, i + 65_536));
    },
    () => {},
  );
  a = createPeer(
    (line) => b.feed(`${line}\n`),
    () => {},
  );
  const big = "y".repeat(16 * 1024 * 1024 + 100);
  b.handle("data.get", () => ({ blob: big }));
  const got = (await a.request("data.get", null, 5000)) as { blob: string };
  assert.equal(got.blob.length, big.length);
});
