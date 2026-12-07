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
