import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { JsonFile } from "./json-file.ts";

test("异步写中 discard 并删除整个目录，不得复活目录或文件", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "json-discard-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started = () => {};
  const start = new Promise<void>((resolve) => {
    started = resolve;
  });
  const original = fs.promises.writeFile.bind(fs.promises);
  t.mock.method(
    fs.promises,
    "writeFile",
    async (...args: Parameters<typeof fs.promises.writeFile>) => {
      await original(...args);
      started();
      await gate;
    },
  );
  const f = new JsonFile(dir, "data.json");
  f.write({ old: true });
  await start;
  f.discard();
  fs.rmSync(dir, { recursive: true, force: true });
  release();
  await delay(100);
  assert.equal(fs.existsSync(path.join(dir, "data.json")), false);
  assert.equal(fs.existsSync(dir), false);
});

test("连续十次合批只落最后一份；compact 无换行；其他调用仍缩进", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "json-batch-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const spy = t.mock.method(fs.promises, "writeFile");
  const f = new JsonFile(dir, "compact.json", { compact: true });
  for (let n = 0; n < 10; n++) f.write({ n });
  await delay(400);
  assert.equal(spy.mock.callCount(), 1);
  assert.equal(
    fs.readFileSync(path.join(dir, "compact.json"), "utf8"),
    '{"n":9}',
  );
  const pretty = new JsonFile(dir, "pretty.json");
  pretty.write({ a: 1 });
  pretty.flush();
  assert.match(fs.readFileSync(path.join(dir, "pretty.json"), "utf8"), /\n/);
});

test("异步写串行；flush 的最新值不能被旧代覆盖", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "json-serial-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started = () => {};
  const start = new Promise<void>((resolve) => {
    started = resolve;
  });
  const original = fs.promises.writeFile.bind(fs.promises);
  let active = 0;
  let peak = 0;
  t.mock.method(
    fs.promises,
    "writeFile",
    async (...args: Parameters<typeof fs.promises.writeFile>) => {
      active++;
      peak = Math.max(peak, active);
      await original(...args);
      started();
      await gate;
      active--;
    },
  );
  const f = new JsonFile(dir, "data.json");
  f.write({ n: 1 });
  await start;
  f.flush();
  assert.deepEqual(f.read(), { n: 1 }, "正在异步写的最终值也能同步 flush");
  f.write({ n: 2 });
  await delay(250);
  f.write({ n: 3 });
  f.flush();
  release();
  await delay(100);
  assert.equal(peak, 1);
  assert.deepEqual(f.read(), { n: 3 });
});

test("discard 后重建同名 JsonFile：旧代清理不删除新实例的临时文件", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "json-recreate-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const releases: (() => void)[] = [];
  const started: Promise<void>[] = [];
  const starts: (() => void)[] = [];
  const gates = [0, 1].map(() => {
    started.push(new Promise<void>((resolve) => starts.push(resolve)));
    return new Promise<void>((resolve) => releases.push(resolve));
  });
  const original = fs.promises.writeFile.bind(fs.promises);
  let writes = 0;
  t.mock.method(
    fs.promises,
    "writeFile",
    async (...args: Parameters<typeof fs.promises.writeFile>) => {
      const n = writes++;
      await original(...args);
      starts[n]?.();
      await gates[n];
    },
  );
  const old = new JsonFile(dir, "cache.json");
  old.write({ old: true });
  await started[0];
  old.discard();
  const next = new JsonFile(dir, "cache.json");
  next.write({ fresh: true });
  await started[1];
  releases[0]?.();
  await delay(50);
  releases[1]?.();
  await delay(100);
  assert.deepEqual(next.read(), { fresh: true });
  assert.deepEqual(fs.readdirSync(dir), ["cache.json"]);
});

test("flush 的新值在写入期间和代数检查后的提交边界都不被旧写覆盖", async (t) => {
  for (const phase of ["write", "commit"] as const) {
    await t.test(phase, async (t) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "json-flush-race-"));
      t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
      let release = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let started = () => {};
      const start = new Promise<void>((resolve) => {
        started = resolve;
      });
      let flushed = () => {};
      const flushDone = new Promise<void>((resolve) => {
        flushed = resolve;
      });
      const f = new JsonFile(dir, "data.json");
      const flushNew = () => {
        f.write({ n: 2 });
        f.flush();
        flushed();
      };
      const writeFile = fs.promises.writeFile.bind(fs.promises);
      const rename = fs.promises.rename.bind(fs.promises);
      t.mock.method(
        fs.promises,
        "writeFile",
        async (...args: Parameters<typeof fs.promises.writeFile>) => {
          await writeFile(...args);
          started();
          await gate;
          if (phase === "commit") {
            // 第一层排到写入的 await 前，第二层排到其后；让同步提交先完成。
            queueMicrotask(() => queueMicrotask(flushNew));
          }
        },
      );
      t.mock.method(
        fs.promises,
        "rename",
        async (...args: Parameters<typeof fs.promises.rename>) => {
          // 变异轮若退回异步改名，模拟线程池直到同步 flush 完成才执行改名。
          await flushDone;
          return rename(...args);
        },
      );
      f.write({ n: 1 });
      await start;
      if (phase === "write") flushNew();
      release();
      await flushDone;
      await delay(100);
      assert.deepEqual(f.read(), { n: 2 });
      assert.deepEqual(fs.readdirSync(dir), ["data.json"]);
    });
  }
});

test("旧写完成时重建的空目录被清理，renameSync 失败也清理临时文件", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "json-cleanup-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let release = () => {};
  let started = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const start = new Promise<void>((resolve) => {
    started = resolve;
  });
  const writeFile = fs.promises.writeFile.bind(fs.promises);
  t.mock.method(
    fs.promises,
    "writeFile",
    async (...args: Parameters<typeof fs.promises.writeFile>) => {
      started();
      await gate;
      fs.mkdirSync(dir, { recursive: true });
      await writeFile(...args);
    },
  );
  const f = new JsonFile(dir, "data.json");
  f.write({ old: true });
  await start;
  f.discard();
  fs.rmSync(dir, { recursive: true, force: true });
  release();
  await delay(100);
  assert.equal(fs.existsSync(dir), false);
  t.mock.method(fs, "renameSync", () => {
    throw new Error("directory removed during write");
  });
  const next = new JsonFile(dir, "data.json");
  next.write({ old: true });
  await delay(350);
  assert.deepEqual(fs.readdirSync(dir), []);
  next.discard();
});

test("存盘读坏了：回 null 让调用方退回默认值，但先把坏文件留一份（不然下一次写就盖掉了）；不存在的不留", (t) => {
  t.mock.method(console, "warn", () => {});
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jf-bad-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "settings.json"), '{"theme": "da');
  assert.equal(new JsonFile(dir, "settings.json").read(), null);
  assert.equal(
    fs.readFileSync(path.join(dir, "settings.json.corrupt"), "utf8"),
    '{"theme": "da',
  );
  assert.equal(new JsonFile(dir, "nope.json").read(), null);
  assert.equal(fs.existsSync(path.join(dir, "nope.json.corrupt")), false);
});

test("一起落盘时一个存盘写不进：后面的照样写，最后把错误报出来", async (t) => {
  t.mock.method(console, "warn", () => {});
  const good = fs.mkdtempSync(path.join(os.tmpdir(), "jf-good-"));
  t.after(() => fs.rmSync(good, { recursive: true, force: true }));
  // 目录的位置上是一个文件：往里建目录、写文件都会失败
  const blocker = path.join(good, "not-a-dir");
  fs.writeFileSync(blocker, "x");
  const bad = new JsonFile(path.join(blocker, "sub"), "bad.json");
  const ok = new JsonFile(good, "ok.json");
  bad.write({ a: 1 });
  ok.write({ b: 2 });
  assert.throws(() => JsonFile.flushAll());
  assert.deepEqual(
    JSON.parse(fs.readFileSync(path.join(good, "ok.json"), "utf8")),
    { b: 2 },
  );
  bad.discard();
});

test("存盘文件只给本人读写（0600）：异步写和退出时的同步落盘都是", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dm-json-mode-"));
  const a = new JsonFile(dir, "a.json");
  a.write({ x: 1 });
  for (let i = 0; i < 100 && !fs.existsSync(path.join(dir, "a.json")); i++)
    await delay(10);
  assert.equal(fs.statSync(path.join(dir, "a.json")).mode & 0o777, 0o600);
  const b = new JsonFile(dir, "b.json");
  b.write({ y: 2 });
  b.flush();
  assert.equal(fs.statSync(path.join(dir, "b.json")).mode & 0o777, 0o600);
});
