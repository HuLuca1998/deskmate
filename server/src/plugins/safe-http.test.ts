import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import {
  BlockedAddressError,
  isPrivateAddress,
  safeRequest,
  TooLargeError,
} from "./safe-http.ts";

let server: http.Server;
let port = 0;
before(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/big") {
      res.writeHead(200);
      res.end("x".repeat(5000));
      return;
    }
    res.writeHead(200, { "content-type": "text/plain", "x-y": "z" });
    res.end(`hi ${req.method}`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
after(() => server.close());

const opts = { allowPrivate: false, timeoutMs: 5000, maxBytes: 1000 };

test("内网地址：回环、私网、链路本地、CGNAT、组播、IPv6 本地和映射的 v4 都算", () => {
  for (const ip of [
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "::1",
    "::",
    "fc00::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "::ffff:10.0.0.1",
    "::ffff:7f00:1",
    "::ffff:a9fe:a9fe",
  ]) {
    assert.ok(isPrivateAddress(ip), ip);
  }
  // 198.18.x.x 是代理 fake-ip 模式下的域名地址，放行（safe-http.ts 头注）
  for (const ip of [
    "198.18.1.231",
    "198.19.255.1",
    "8.8.8.8",
    "172.32.0.1",
    "100.128.0.1",
    "1.1.1.1",
    "2606:4700::1111",
    "::ffff:8.8.8.8",
  ]) {
    assert.ok(!isPrivateAddress(ip), ip);
  }
  assert.ok(isPrivateAddress("not an ip"), "认不出的当内网");
});

test("字面的本机地址：不许连；清单明写了才放行", async () => {
  await assert.rejects(
    safeRequest(
      new URL(`http://127.0.0.1:${port}/`),
      { method: "GET", headers: {} },
      opts,
    ),
    BlockedAddressError,
  );
  const ok = await safeRequest(
    new URL(`http://127.0.0.1:${port}/`),
    { method: "GET", headers: {} },
    { ...opts, allowPrivate: true },
  );
  assert.equal(ok.status, 200);
  assert.equal(ok.body, "hi GET");
  assert.equal(ok.headers["x-y"], "z");
});

test("域名解析到本机：在连接用的解析里拦下", async () => {
  await assert.rejects(
    safeRequest(
      new URL(`http://localhost:${port}/`),
      { method: "GET", headers: {} },
      opts,
    ),
    BlockedAddressError,
  );
});

test("回复超过上限：边收边数，超了就断", async () => {
  await assert.rejects(
    safeRequest(
      new URL(`http://127.0.0.1:${port}/big`),
      { method: "GET", headers: {} },
      { ...opts, allowPrivate: true },
    ),
    TooLargeError,
  );
});
