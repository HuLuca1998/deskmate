import fs from "node:fs";
import path from "node:path";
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

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function writeAtomic(target: string, content: Buffer | string): void {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.tmp-${process.pid}`;
  fs.writeFileSync(temp, content);
  fs.renameSync(temp, target);
}

function copyFileIfMissing(src: string, dest: string): boolean {
  if (fs.existsSync(dest)) return false;
  try {
    const st = fs.lstatSync(src);
    if (!st.isFile()) return false;
    writeAtomic(dest, fs.readFileSync(src));
    return true;
  } catch {
    return false;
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
): void {
  const map = readJsonRecord(legacyFile);
  if (!map) return;
  for (const [id, val] of Object.entries(map)) {
    if (!PLUGIN_ID.test(id)) continue;
    const obj = record(val);
    if (!obj) continue;
    const dest = targetOf(id);
    if (fs.existsSync(dest)) continue;
    writeAtomic(dest, JSON.stringify(obj, null, 2));
    out.push(id);
  }
}

function copyLegacyPlugins(
  legacyPluginsDir: string,
  home: DeskmateHome,
  out: string[],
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
    }
  }
}

function copyLegacyUpdates(legacyUpdatesDir: string, targetDir: string): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(legacyUpdatesDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isFile() || entry.isSymbolicLink()) continue;
    copyFileIfMissing(
      path.join(legacyUpdatesDir, entry.name),
      path.join(targetDir, entry.name),
    );
  }
}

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

  const pairs: readonly [string, string][] = [
    ["settings-v2.json", home.files.settings],
    ["dock-v1.json", home.files.dock],
    ["placements-v1.json", home.files.placements],
    ["discord-v1.json", home.files.discord],
    ["pet-linkages-v1.json", home.files.petLinkages],
    ["plugins-v1.json", home.files.pluginRegistry],
  ];
  for (const [legacyName, dest] of pairs) {
    if (copyFileIfMissing(path.join(legacyDir, legacyName), dest)) {
      report.copiedFiles.push(legacyName);
    }
  }

  unpackLegacyPluginMap(
    path.join(legacyDir, "plugin-settings-v1.json"),
    (id) => pluginSettingFile(home, id),
    report.migratedPluginSettings,
  );
  unpackLegacyPluginMap(
    path.join(legacyDir, "plugin-data-v1.json"),
    (id) => pluginDataFile(home, id),
    report.migratedPluginData,
  );
  copyLegacyPlugins(
    path.join(legacyDir, "plugins"),
    home,
    report.copiedPlugins,
  );
  copyLegacyUpdates(path.join(legacyDir, "updates"), home.updatesCacheDir);
  return report;
}
