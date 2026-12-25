import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  createDeskmateHome,
  ensureHomeDirs,
  pluginCacheDir,
  pluginDataFile,
  pluginInstallDir,
  pluginSettingFile,
  pluginStateDir,
  resolveDeskmateHome,
} from "./home.ts";

test("resolveDeskmateHome：默认 ~/.deskmate，支持 DESKMATE_HOME 与波浪线展开", () => {
  assert.equal(
    resolveDeskmateHome({}, "/Users/alice"),
    path.join("/Users/alice", ".deskmate"),
  );
  assert.equal(
    resolveDeskmateHome({ DESKMATE_HOME: "  ~/custom-dm  " }, "/Users/alice"),
    path.resolve("/Users/alice/custom-dm"),
  );
  assert.equal(
    resolveDeskmateHome({ DESKMATE_HOME: "/tmp/dm-test" }, "/Users/alice"),
    path.resolve("/tmp/dm-test"),
  );
});

test("createDeskmateHome 与 ensureHomeDirs：生成标准目录树并隔离插件路径", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "dm-home-"));
  const home = createDeskmateHome(path.join(base, ".deskmate"));
  ensureHomeDirs(home);

  for (const dir of [
    home.root,
    home.configDir,
    home.pluginsDir,
    home.pluginsInstalledDir,
    home.pluginsStateDir,
    home.cacheDir,
    home.updatesCacheDir,
    home.pluginsCacheDir,
    home.dataDir,
    home.binDir,
    home.toolsDir,
    home.logsDir,
  ]) {
    assert.ok(fs.existsSync(dir), `目录应存在：${dir}`);
  }
  assert.equal(
    pluginInstallDir(home, "lyrics"),
    path.join(home.pluginsInstalledDir, "lyrics"),
  );
  assert.equal(
    pluginStateDir(home, "lyrics"),
    path.join(home.pluginsStateDir, "lyrics"),
  );
  assert.equal(
    pluginSettingFile(home, "lyrics"),
    path.join(home.pluginsStateDir, "lyrics", "setting.json"),
  );
  assert.equal(
    pluginDataFile(home, "lyrics"),
    path.join(home.pluginsStateDir, "lyrics", "data.json"),
  );
  assert.equal(
    pluginCacheDir(home, "lyrics"),
    path.join(home.pluginsCacheDir, "lyrics"),
  );

  // 非法插件 id（路径穿越）直接拒绝
  assert.throws(() => pluginStateDir(home, "../evil"));
  assert.throws(() => pluginCacheDir(home, "Bad_Id"));
});

test("ensureHomeDirs：根目录只给本人（0700）；已经用宽权限建出来的也收紧", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "dm-home-mode-"));
  const root = path.join(base, ".deskmate");
  // 日志、存盘先一步用默认权限把目录建出来了
  fs.mkdirSync(root, { recursive: true, mode: 0o755 });
  fs.chmodSync(root, 0o755);
  ensureHomeDirs(createDeskmateHome(root));
  assert.equal(fs.statSync(root).mode & 0o777, 0o700);
  const fresh = path.join(base, "fresh");
  ensureHomeDirs(createDeskmateHome(fresh));
  assert.equal(fs.statSync(fresh).mode & 0o777, 0o700);
});
