import fs from "node:fs";
import path from "node:path";
import { record } from "../contract/chat/shape.ts";
import { PLUGIN_ID } from "../contract/plugins/manifest.ts";
import {
  type DeskmateHome,
  ensureHomeDirs,
  pluginDataFile,
  pluginInstallDir,
  pluginSettingFile,
} from "./home.ts";

/**
 * 从旧版 Electron userData 目录（~/Library/Application Support/Deskmate/）自动迁移到 ~/.deskmate/
 * （docs/adr-014-专属数据目录与缓存隔离.md §2.2）。
 *
 * 原则：
 * 1. 幂等且只补缺：目标已存在时绝不覆盖；
 * 2. 原子写入：先写 .tmp 再改名；
 * 3. 只复制不删旧文件：用户回退旧版 app 也不会丢配置。
 */
export interface MigrationReport {
  copiedFiles: string[];
  copiedPlugins: string[];
  migratedPluginSettings: string[];
  migratedPluginData: string[];
}

function writeAtomic(target: string, content: Buffer | string): void {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.tmp-${process.pid}`;
  fs.writeFileSync(temp, content);
  fs.renameSync(temp, target);
}

/** 回 failed：旧文件在，但没拷成（读不了、写不进）——和「没有这个文件」「目标已经有了」不是一回事 */
function copyFileIfMissing(
  src: string,
  dest: string,
): "copied" | "skipped" | "failed" {
  if (fs.existsSync(dest)) return "skipped";
  let st: fs.Stats;
  try {
    st = fs.lstatSync(src);
  } catch {
    return "skipped";
  }
  if (!st.isFile()) return "skipped";
  try {
    writeAtomic(dest, fs.readFileSync(src));
    return "copied";
  } catch {
    return "failed";
  }
}

function readJsonRecord(file: string): Record<string, unknown> | undefined {
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile()) return undefined;
    return record(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch {
    return undefined;
  }
}

function unpackLegacyPluginMap(
  legacyFile: string,
  targetOf: (id: string) => string,
  out: string[],
  failed: string[],
): void {
  const map = readJsonRecord(legacyFile);
  if (!map) return;
  for (const [id, val] of Object.entries(map)) {
    if (!PLUGIN_ID.test(id)) continue;
    const obj = record(val);
    if (!obj) continue;
    const dest = targetOf(id);
    if (fs.existsSync(dest)) continue;
    try {
      writeAtomic(dest, JSON.stringify(obj, null, 2));
      out.push(id);
    } catch {
      failed.push(`${path.basename(legacyFile)}:${id}`);
    }
  }
}

function copyLegacyPlugins(
  legacyPluginsDir: string,
  home: DeskmateHome,
  out: string[],
  failed: string[],
): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(legacyPluginsDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    if (!PLUGIN_ID.test(entry.name)) continue;
    const dest = pluginInstallDir(home, entry.name);
    if (fs.existsSync(dest)) continue;
    const src = path.join(legacyPluginsDir, entry.name);
    const temp = `${dest}.migrating-${process.pid}`;
    try {
      fs.rmSync(temp, { recursive: true, force: true });
      fs.cpSync(src, temp, { recursive: true, verbatimSymlinks: true });
      fs.renameSync(temp, dest);
      out.push(entry.name);
    } catch {
      fs.rmSync(temp, { recursive: true, force: true });
      failed.push(`plugins/${entry.name}`);
    }
  }
}

/** 迁过一次的标记（放在专属数据目录的根上） */
export const MIGRATED_MARK = "migrated-v1.json";

export function migrateLegacyUserData(
  legacyDir: string,
  home: DeskmateHome,
): MigrationReport {
  const report: MigrationReport = {
    copiedFiles: [],
    copiedPlugins: [],
    migratedPluginSettings: [],
    migratedPluginData: [],
  };
  ensureHomeDirs(home);
  if (path.resolve(legacyDir) === home.root) return report;
  if (!fs.existsSync(legacyDir)) return report;
  // 只迁一次。以前每次启动都跑、只看「目标在不在」，而旧目录是永久留着的：主人卸掉的插件、
  // 删掉想重置的配置，下次启动又从旧目录里回来了
  const marker = path.join(home.root, MIGRATED_MARK);
  if (fs.existsSync(marker)) return report;

  const pairs: readonly [string, string][] = [
    ["settings-v2.json", home.files.settings],
    ["dock-v1.json", home.files.dock],
    ["placements-v1.json", home.files.placements],
    ["discord-v1.json", home.files.discord],
    ["plugins-v1.json", home.files.pluginRegistry],
  ];
  // 旧文件在、却没拷成的（读不了、写不进）：记下来，有这种的这次不写「迁过了」的标记
  const failed: string[] = [];
  for (const [legacyName, dest] of pairs) {
    const got = copyFileIfMissing(path.join(legacyDir, legacyName), dest);
    if (got === "copied") report.copiedFiles.push(legacyName);
    else if (got === "failed") failed.push(legacyName);
  }

  unpackLegacyPluginMap(
    path.join(legacyDir, "plugin-settings-v1.json"),
    (id) => pluginSettingFile(home, id),
    report.migratedPluginSettings,
    failed,
  );
  unpackLegacyPluginMap(
    path.join(legacyDir, "plugin-data-v1.json"),
    (id) => pluginDataFile(home, id),
    report.migratedPluginData,
    failed,
  );
  copyLegacyPlugins(
    path.join(legacyDir, "plugins"),
    home,
    report.copiedPlugins,
    failed,
  );
  // 有没拷成的：不写标记，下次启动再试（拷的都是「目标没有才拷」，重来一遍不会盖掉什么）。
  // 以前照样写标记：那几个文件以后再也不迁，主人的设置、版面就悄悄留在旧目录里了
  if (failed.length > 0) return report;
  // 更新包不迁：是能重新下载的缓存，迁过来只会把旧安装包带进新目录（主人清了缓存下次启动又回来）
  try {
    fs.writeFileSync(
      marker,
      `${JSON.stringify({ at: new Date().toISOString(), from: legacyDir, report }, null, 2)}\n`,
      { mode: 0o600 },
    );
  } catch {
    // 标记写不进去：这次照常用，下次启动会再迁一遍（和以前一样）
  }
  return report;
}
