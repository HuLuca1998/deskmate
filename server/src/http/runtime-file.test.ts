import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { RUNTIME_FILE, runtimeHolder, writeRuntime } from "./runtime-file.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "dm-runtime-"));
const runtime = (pid: number, port: number) => ({
  port,
  token: "t".repeat(32),
  pid,
  version: "0",
});

test("数据目录有没有人占着：进程在、它记下的端口也有人听才算；进程号被别人用了的残留文件不算", async () => {
  const server = net.createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as net.AddressInfo;
  try {
    // 真在跑的：别的进程号（这里拿父进程顶一下，它肯定活着）、端口有人听
    const live = tmp();
    writeRuntime(live, runtime(process.ppid, port));
    assert.equal(await runtimeHolder(live), process.ppid);
    // 自己写的不算别人
    const mine = tmp();
    writeRuntime(mine, runtime(process.pid, port));
    assert.equal(await runtimeHolder(mine), undefined);
  } finally {
    server.close();
  }
  // 残留：那个进程号现在是别的活着的进程，但它记下的端口没人听
  const closed = net.createServer();
  await new Promise<void>((r) => closed.listen(0, "127.0.0.1", r));
  const dead = (closed.address() as net.AddressInfo).port;
  await new Promise((r) => closed.close(r));
  const stale = tmp();
  writeRuntime(stale, runtime(process.ppid, dead));
  assert.equal(await runtimeHolder(stale), undefined, "残留文件不该拦住启动");
  // 进程已经没了、文件坏了、没有文件
  const gone = tmp();
  writeRuntime(gone, runtime(2 ** 30, dead));
  assert.equal(await runtimeHolder(gone), undefined);
  const broken = tmp();
  fs.writeFileSync(path.join(broken, RUNTIME_FILE), "{not json");
  assert.equal(await runtimeHolder(broken), undefined);
  assert.equal(await runtimeHolder(tmp()), undefined);
});
