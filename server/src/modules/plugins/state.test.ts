import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { EventHub } from "../../http/events-hub.ts";
import {
  dataQuotaBytes,
  PLUGIN_CACHE_MAX_BYTES,
  PLUGIN_DATA_MAX_BYTES,
  PluginState,
} from "./state.ts";

for (const kind of ["data", "cache"] as const) {
  test(`${kind} 字节上限含键和 JSON 标点，中文按 UTF-8 有意收紧`, () => {
    const s = new PluginState({}, new EventHub());
    const max =
      kind === "cache" ? PLUGIN_CACHE_MAX_BYTES : PLUGIN_DATA_MAX_BYTES;
    const save = kind === "cache" ? s.saveCache.bind(s) : s.saveData.bind(s);
    const patch = kind === "cache" ? s.patchCache.bind(s) : s.patchData.bind(s);
    const read = () => s[kind]("sample");
    try {
      save("sample", { a: "x".repeat(max - 8) });
      assert.equal(Buffer.byteLength(JSON.stringify(read())), max);
      assert.throws(() => patch("sample", "b", 0));
      assert.deepEqual(Object.keys(read()), ["a"]);
      patch("sample", "a", "small");
      patch("sample", "b", 1);
      patch("sample", "a", null);
      assert.deepEqual(read(), { b: 1 });
      assert.throws(() =>
        save("sample", { a: "中".repeat(Math.ceil(max / 3)) }),
      );
      assert.throws(() =>
        patch("sample", "b", "中".repeat(Math.ceil(max / 3))),
      );
    } finally {
      s.flush();
    }
  });
}

test("patchCache 只 stringify 改动的键；旧键重算大小会放过的可变 toJSON 不能影响限额", () => {
  const s = new PluginState({}, new EventHub());
  let calls = 0;
  let shrink = false;
  const old = {
    toJSON() {
      calls++;
      return shrink ? "" : "x".repeat(PLUGIN_CACHE_MAX_BYTES - 8);
    },
  };
  s.saveCache("sample", { a: old });
  calls = 0;
  shrink = true;
  try {
    assert.throws(() => s.patchCache("sample", "b", "new"));
    assert.equal(calls, 0, "patch 不得重新序列化整份缓存");
  } finally {
    s.flush();
  }
});

test("读盘重建字节表；清空和整份替换重建；插件 data/cache 紧凑存盘", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "state-bytes-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dirs = {
    stateDir: path.join(dir, "state"),
    cacheDir: path.join(dir, "cache"),
  };
  const s = new PluginState(dirs, new EventHub());
  s.saveCache("sample", { old: "中文" });
  s.saveData("sample", { old: 2 });
  s.flush();
  const next = new PluginState(dirs, new EventHub());
  t.after(() => next.flush());
  next.patchCache("sample", "old", null);
  next.patchCache("sample", "new", 3);
  next.patchData("sample", "new", 4);
  assert.deepEqual(next.cache("sample"), { new: 3 });
  assert.deepEqual(next.data("sample"), { old: 2, new: 4 });
  next.clearCache("sample");
  next.patchCache("sample", "fresh", 5);
  next.flush();
  for (const [root, name] of [
    [dirs.stateDir, "data.json"],
    [dirs.cacheDir, "cache.json"],
  ]) {
    assert.doesNotMatch(
      fs.readFileSync(path.join(root ?? "", "sample", name ?? ""), "utf8"),
      /\n/,
    );
  }
});

test("数据配额：按清单申请到的上限放开，不给就是 1 MB", () => {
  const s = new PluginState({}, new EventHub());
  const big = "x".repeat(1024 * 1024);
  assert.throws(() => s.patchData("p", "k", big), {
    message: "err.request.tooLarge",
  });
  s.patchData("p", "k", big, dataQuotaBytes(2));
  assert.equal(typeof s.data("p").k, "string");
  assert.throws(() => s.saveData("p", { a: big, b: big }, dataQuotaBytes(2)), {
    message: "err.request.tooLarge",
  });
  assert.equal(dataQuotaBytes(undefined), PLUGIN_DATA_MAX_BYTES);
});
