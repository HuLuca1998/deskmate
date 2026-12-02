import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { EventHub } from "../../http/events-hub.ts";
import {
  createDeskmateHome,
  ensureHomeDirs,
  pluginDataFile,
  pluginSettingFile,
} from "../../store/home.ts";
import { PluginState } from "../plugins/state.ts";
import { StorageService } from "./service.ts";

test("StorageService：统计各插件与更新缓存，清理缓存绝不动配置与持久数据", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "dm-storage-"));
  const home = createDeskmateHome(path.join(base, ".deskmate"));
  ensureHomeDirs(home);
  const events = new EventHub();
  const seen: string[] = [];
  events.subscribe((e) => seen.push(e.type));
  const pluginState = new PluginState(
    { stateDir: home.pluginsStateDir, cacheDir: home.pluginsCacheDir },
    events,
  );
  const opened: string[] = [];
  const storage = new StorageService({
    home,
    displayHomeDir: home.root,
    pluginState,
    events,
    openDir: (dir) => {
      opened.push(dir);
      return undefined;
    },
  });

  // 写入配置、持久数据、两个插件隔离缓存、更新缓存
  fs.writeFileSync(home.files.settings, JSON.stringify({ ok: true }));
  pluginState.seedSettings("lyrics", [], {});
  pluginState.saveData("lyrics", { offset: 100 });
  pluginState.patchCache("lyrics", "song-a", { lines: ["a".repeat(400)] });
  pluginState.patchCache("monitor", "hist", { samples: [1, 2, 3] });
  fs.writeFileSync(path.join(home.updatesCacheDir, "pkg.zip"), "z".repeat(200));
  pluginState.flush();

  const before = storage.summary();
  assert.equal(before.homeDir, home.root);
  assert.equal(before.updatesCacheBytes, 200);
  assert.equal(before.pluginsCache.length, 2);
  assert.equal(before.pluginsCache[0]?.id, "lyrics", "按字节降序");
  assert.ok(before.totalCacheBytes > 600);

  // 单独清理 lyrics 缓存：monitor 与更新缓存不变，lyrics 的 setting.json 与 data.json 完好无损
  const clearedEvents: string[] = [];
  pluginState.subscribe("lyrics", (e) => clearedEvents.push(e.type));
  const afterLyrics = storage.clearCache({
    scope: "plugin",
    pluginId: "lyrics",
  });
  assert.deepEqual(clearedEvents, ["cache.cleared"]);
  assert.equal(
    afterLyrics.pluginsCache.some((p) => p.id === "lyrics"),
    false,
  );
  assert.equal(
    afterLyrics.pluginsCache.some((p) => p.id === "monitor"),
    true,
  );
  assert.equal(afterLyrics.updatesCacheBytes, 200);
  assert.ok(fs.existsSync(pluginSettingFile(home, "lyrics")));
  assert.ok(fs.existsSync(pluginDataFile(home, "lyrics")));
  assert.deepEqual(pluginState.data("lyrics"), { offset: 100 });

  // 清理全部缓存：更新与所有插件缓存归零，配置与业务数据仍在
  const afterAll = storage.clearCache({ scope: "all" });
  assert.equal(afterAll.totalCacheBytes, 0);
  assert.equal(afterAll.updatesCacheBytes, 0);
  assert.deepEqual(afterAll.pluginsCache, []);
  assert.ok(fs.existsSync(home.files.settings));
  assert.ok(fs.existsSync(pluginSettingFile(home, "lyrics")));
  assert.deepEqual(pluginState.data("lyrics"), { offset: 100 });
  assert.ok(seen.includes("storage.changed"));

  // 白名单访达打开
  await storage.openPath({ target: "home" });
  await storage.openPath({ target: "pluginState", pluginId: "lyrics" });
  assert.deepEqual(opened, [
    home.root,
    path.join(home.pluginsStateDir, "lyrics"),
  ]);
});
