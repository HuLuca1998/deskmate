import assert from "node:assert/strict";
import { test } from "node:test";
import { dataUrlToBlob } from "./snapshot.ts";

test("base64 的 data: 地址拆成同类型、同字节的 Blob", async () => {
  const bytes = [0xff, 0xd8, 0xff, 0x00, 0x41];
  const url = `data:image/jpeg;base64,${btoa(String.fromCharCode(...bytes))}`;
  const blob = dataUrlToBlob(url);
  assert.ok(blob);
  assert.equal(blob.type, "image/jpeg");
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], bytes);
});

test("不是 base64 的 data: 地址、坏的 base64、别的地址都不认", () => {
  assert.equal(dataUrlToBlob("data:text/plain,abcd"), undefined);
  assert.equal(dataUrlToBlob("data:image/jpeg;base64,@@@"), undefined);
  assert.equal(dataUrlToBlob("https://example.com/a.jpg"), undefined);
});
