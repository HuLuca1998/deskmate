import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  createDeskmateHome,
  pluginDataFile,
  pluginInstallDir,
  pluginSettingFile,
} from "./home.ts";
import { MIGRATED_MARK, migrateLegacyUserData } from "./migrate.ts";

test("migrateLegacyUserData：把旧配置、插件源码和拆包后的插件状态安全迁到 ~/.deskmate", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "dm-migrate-"));
  const legacy = path.join(base, "Application Support", "Deskmate");
  fs.mkdirSync(path.join(legacy, "plugins", "lyrics"), { recursive: true });
  fs.mkdirSync(path.join(legacy, "plugins", ".staging"), { recursive: true });
  fs.mkdirSync(path.join(legacy, "updates"), { recursive: true });

  fs.writeFileSync(
    path.join(legacy, "settings-v2.json"),
    JSON.stringify({ appearance: { mode: "dark" } }),
  );
  fs.writeFileSync(
    path.join(legacy, "plugins-v1.json"),
    JSON.stringify({ plugins: [{ id: "lyrics" }] }),
  );
  fs.writeFileSync(
    path.join(legacy, "plugin-settings-v1.json"),
    JSON.stringify({ lyrics: { offset: 0.5 }, "../bad": { x: 1 } }),
  );
  fs.writeFileSync(
    path.join(legacy, "plugin-data-v1.json"),
    JSON.stringify({ lyrics: { customOffsets: { s1: 120 } } }),
  );
  fs.writeFileSync(
    path.join(legacy, "plugins", "lyrics", "deskmate-plugin.json"),
    JSON.stringify({ id: "lyrics" }),
  );
  fs.writeFileSync(path.join(legacy, "updates", "Deskmate.zip"), "zipbytes");

  const home = createDeskmateHome(path.join(base, ".deskmate"));
  const report = migrateLegacyUserData(legacy, home);

  assert.deepEqual(report.copiedFiles.sort(), [
    "plugins-v1.json",
    "settings-v2.json",
  ]);
  assert.deepEqual(report.copiedPlugins, ["lyrics"]);
  assert.deepEqual(report.migratedPluginSettings, ["lyrics"]);
  assert.deepEqual(report.migratedPluginData, ["lyrics"]);

  assert.deepEqual(JSON.parse(fs.readFileSync(home.files.settings, "utf8")), {
    appearance: { mode: "dark" },
  });
  assert.deepEqual(
    JSON.parse(fs.readFileSync(pluginSettingFile(home, "lyrics"), "utf8")),
    { offset: 0.5 },
  );
  assert.deepEqual(
    JSON.parse(fs.readFileSync(pluginDataFile(home, "lyrics"), "utf8")),
    { customOffsets: { s1: 120 } },
  );
  assert.ok(
    fs.existsSync(
      path.join(pluginInstallDir(home, "lyrics"), "deskmate-plugin.json"),
    ),
  );
  assert.ok(
    !fs.existsSync(path.join(home.pluginsInstalledDir, ".staging")),
    ".staging 不应被迁移",
  );
  assert.ok(
    !fs.existsSync(path.join(home.updatesCacheDir, "Deskmate.zip")),
    "更新包是能重下的缓存，不迁",
  );
  assert.ok(
    fs.existsSync(path.join(home.root, MIGRATED_MARK)),
    "迁完留一个标记",
  );

  // 幂等且不覆盖：修改新目录后再跑迁移，旧文件不会盖掉新修改
  fs.writeFileSync(
    home.files.settings,
    JSON.stringify({ appearance: { mode: "light" } }),
  );
  // 主人之后删掉的东西（卸了插件、删配置想重置）：再启动不从旧目录里回来
  fs.rmSync(pluginInstallDir(home, "lyrics"), { recursive: true, force: true });
  fs.rmSync(pluginSettingFile(home, "lyrics"), { force: true });
  const second = migrateLegacyUserData(legacy, home);
  assert.deepEqual(second.copiedFiles, []);
  assert.deepEqual(second.copiedPlugins, []);
  assert.deepEqual(second.migratedPluginSettings, []);
  assert.deepEqual(JSON.parse(fs.readFileSync(home.files.settings, "utf8")), {
    appearance: { mode: "light" },
  });
  assert.ok(
    !fs.existsSync(pluginInstallDir(home, "lyrics")),
    "卸掉的插件没有复活",
  );
  assert.ok(
    !fs.existsSync(pluginSettingFile(home, "lyrics")),
    "删掉的设置没有复活",
  );
});

test("有旧文件没拷成（读不了）：这次不写「迁过了」的标记，下次启动再试，拷成了才写", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "dm-migrate-"));
  const legacy = path.join(base, "Application Support", "Deskmate");
  fs.mkdirSync(legacy, { recursive: true });
  const settings = path.join(legacy, "settings-v2.json");
  fs.writeFileSync(settings, JSON.stringify({ appearance: { mode: "dark" } }));
  fs.writeFileSync(path.join(legacy, "dock-v1.json"), JSON.stringify({ a: 1 }));
  // 这一个读不了（权限）
  fs.chmodSync(settings, 0o000);
  const home = createDeskmateHome(path.join(base, ".deskmate"));
  try {
    const first = migrateLegacyUserData(legacy, home);
    assert.deepEqual(first.copiedFiles, ["dock-v1.json"], "读得了的照常迁");
    assert.equal(
      fs.existsSync(path.join(home.root, MIGRATED_MARK)),
      false,
      "有没拷成的：不能标成迁过了",
    );
  } finally {
    fs.chmodSync(settings, 0o644);
  }
  const second = migrateLegacyUserData(legacy, home);
  assert.deepEqual(second.copiedFiles, ["settings-v2.json"], "下次补上这一个");
  assert.ok(fs.existsSync(path.join(home.root, MIGRATED_MARK)));
  assert.deepEqual(JSON.parse(fs.readFileSync(home.files.settings, "utf8")), {
    appearance: { mode: "dark" },
  });
  fs.rmSync(base, { recursive: true, force: true });
});
