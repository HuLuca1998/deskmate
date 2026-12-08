import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { placeholderManifest } from "../contract/plugins/info.ts";
import { forgetPluginFiles, hostPage, servePluginFile } from "./files.ts";

test("后台 host 明确以 main 连接", () => {
  assert.match(
    hostPage({ ...placeholderManifest("sample"), main: "main.js" }).js,
    /connect\(\{ role: "main" \}\)/,
  );
});

test("文件缓存：同提交不读盘，换提交和 forget 后重读，保持 no-store", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "file-cache-"));
  const m = placeholderManifest("sample");
  forgetPluginFiles(m.id);
  t.after(() => {
    forgetPluginFiles(m.id);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  fs.writeFileSync(path.join(dir, "a.js"), "a");
  let reads = 0;
  const read = async (file: string) => {
    reads++;
    return new Uint8Array(await fs.promises.readFile(file));
  };
  const get = (commit: string) =>
    servePluginFile(
      new URL("deskmate-plugin://sample/a.js"),
      m,
      dir,
      undefined,
      commit,
      read,
    );
  const first = await get("one");
  assert.equal(await first.text(), "a");
  const stat = t.mock.method(fs.promises, "stat");
  await get("one");
  assert.equal(reads, 1);
  assert.equal(stat.mock.callCount(), 0);
  fs.writeFileSync(path.join(dir, "a.js"), "b");
  assert.equal(await (await get("two")).text(), "b");
  assert.equal(reads, 2);
  forgetPluginFiles(m.id);
  await get("two");
  assert.equal(reads, 3);
  assert.equal(first.headers.get("cache-control"), "no-store");
});

test("文件缓存：超过 4 MiB 不缓存；32 MiB 按最近使用顺序淘汰", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "file-lru-"));
  const m = placeholderManifest("lru-test");
  forgetPluginFiles(m.id);
  t.after(() => {
    forgetPluginFiles(m.id);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  for (let n = 0; n < 10; n++)
    fs.writeFileSync(path.join(dir, `${n}.js`), "stub");
  const reads = new Map<string, number>();
  const get = (n: number) =>
    servePluginFile(
      new URL(`deskmate-plugin://${m.id}/${n}.js`),
      m,
      dir,
      undefined,
      "one",
      async (file) => {
        const name = path.basename(file);
        reads.set(name, (reads.get(name) ?? 0) + 1);
        return new Uint8Array(4 * 1024 * 1024 + (n === 9 ? 1 : 0));
      },
    );
  const count = (n: number) => reads.get(`${n}.js`);
  await get(9);
  await get(9);
  assert.equal(count(9), 2);
  for (let n = 0; n < 8; n++) await get(n);
  await get(0);
  await get(8); // 0 最近使用，淘汰 1
  await get(0);
  assert.equal(count(0), 1);
  await get(1);
  assert.equal(count(1), 2);
});

test("hostPage：activate 成功后报告 runtime，五秒内最多一次；activate 失败没有 runtime 监听", async () => {
  const { runInNewContext } = await import("node:vm");
  const code = hostPage({
    ...placeholderManifest("sample"),
    main: "main.js",
  }).js;
  for (const activationFails of [false, true]) {
    const listeners = new Map<
      string,
      (event: { error?: unknown; reason?: unknown }) => void
    >();
    const reports: { message: string; phase?: string }[] = [];
    let now = 0;
    // 模拟加载到的插件模块与 SDK；实际运行生成的宿主脚本及错误监听。
    const script = code
      .replace(/^import .*;$/m, "const connect = async () => ({});")
      .replace(/await import\([^\n]+\)/, "({ activate: activate })");
    await runInNewContext(`(async () => { ${script} })()`, {
      activate: async () => {
        if (activationFails) throw new Error("activate failed");
      },
      addEventListener: (
        name: string,
        fn: (event: { error?: unknown; reason?: unknown }) => void,
      ) => listeners.set(name, fn),
      Date: { now: () => now },
      Error,
      fetch: async (_url: string, init: { body: string }) => {
        reports.push(JSON.parse(init.body));
      },
    });
    if (activationFails) {
      assert.equal(listeners.size, 0);
      assert.deepEqual(reports, [{ message: "activate failed" }]);
    } else {
      listeners.get("error")?.({ error: new Error("runtime failed") });
      listeners.get("unhandledrejection")?.({ reason: "ignored burst" });
      now = 4999;
      listeners.get("error")?.({ error: "still ignored" });
      now = 5000;
      listeners.get("unhandledrejection")?.({ reason: "next" });
      assert.deepEqual(reports, [
        { message: "runtime failed", phase: "runtime" },
        { message: "next", phase: "runtime" },
      ]);
    }
  }
});

test("sdk 的几个模块都发在 /__deskmate/ 下，名单外的同名文件不当 sdk 发", async () => {
  const m = placeholderManifest("sample");
  const asked: (string | undefined)[] = [];
  const get = (name: string) =>
    servePluginFile(
      new URL(`deskmate-plugin://sample/__deskmate/${name}`),
      m,
      os.tmpdir(),
      (n) => {
        asked.push(n);
        return `// ${n}`;
      },
    );
  assert.equal(await (await get("sdk.js")).text(), "// sdk.js");
  assert.equal(
    await (await get("sdk-workspace.js")).text(),
    "// sdk-workspace.js",
  );
  assert.equal((await get("sdk-types.js")).status, 404);
  assert.equal((await get("constructor")).status, 404);
  assert.deepEqual(asked, ["sdk.js", "sdk-workspace.js"]);
});
