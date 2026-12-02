import assert from "node:assert/strict";
import { test } from "node:test";
import {
  readClearCache,
  readOpenStorage,
  readStorageSummary,
} from "./storage.ts";

test("readStorageSummary：合法通过，负数、非整数、非法插件 id 拒绝", () => {
  const valid = {
    homeDir: "/Users/luca/.deskmate",
    updatesCacheBytes: 1024,
    pluginsCache: [{ id: "lyrics", bytes: 4096 }],
    totalCacheBytes: 5120,
  };
  assert.deepEqual(readStorageSummary(valid), valid);
  assert.equal(readStorageSummary({ ...valid, homeDir: "" }), undefined);
  assert.equal(
    readStorageSummary({ ...valid, totalCacheBytes: -1 }),
    undefined,
  );
  assert.equal(
    readStorageSummary({ ...valid, updatesCacheBytes: 1.5 }),
    undefined,
  );
  assert.equal(
    readStorageSummary({
      ...valid,
      pluginsCache: [{ id: "../evil", bytes: 10 }],
    }),
    undefined,
  );
});

test("readClearCache：按 scope 白名单与插件 id 校验", () => {
  assert.deepEqual(readClearCache({ scope: "all" }), { scope: "all" });
  assert.deepEqual(readClearCache({ scope: "updates" }), { scope: "updates" });
  assert.deepEqual(readClearCache({ scope: "plugin", pluginId: "lyrics" }), {
    scope: "plugin",
    pluginId: "lyrics",
  });
  assert.equal(readClearCache({ scope: "plugin" }), undefined);
  assert.equal(
    readClearCache({ scope: "plugin", pluginId: "../etc" }),
    undefined,
  );
  assert.equal(readClearCache({ scope: "config" }), undefined);
});

test("readOpenStorage：只接受白名单目录与合法插件 id", () => {
  assert.deepEqual(readOpenStorage({ target: "home" }), { target: "home" });
  assert.deepEqual(readOpenStorage({ target: "plugins" }), {
    target: "plugins",
  });
  assert.deepEqual(readOpenStorage({ target: "cache" }), { target: "cache" });
  assert.deepEqual(
    readOpenStorage({ target: "pluginState", pluginId: "lyrics" }),
    { target: "pluginState", pluginId: "lyrics" },
  );
  assert.deepEqual(
    readOpenStorage({ target: "pluginCache", pluginId: "monitor" }),
    { target: "pluginCache", pluginId: "monitor" },
  );
  assert.equal(readOpenStorage({ target: "pluginState" }), undefined);
  assert.equal(
    readOpenStorage({ target: "pluginCache", pluginId: "../root" }),
    undefined,
  );
  assert.equal(readOpenStorage({ target: "/etc/passwd" }), undefined);
});
