import fs from "node:fs";
import path from "node:path";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { PLUGIN_ID } from "../../contract/plugins/manifest.ts";
import type {
  ClearCacheInput,
  OpenStorageInput,
  PluginCacheUsage,
  StorageSummary,
} from "../../contract/storage.ts";
import type { EventHub } from "../../http/events-hub.ts";
import {
  type DeskmateHome,
  ensureHomeDirs,
  pluginCacheDir,
  pluginStateDir,
} from "../../store/home.ts";
import type { PluginState } from "../plugins/state.ts";

/**
 * 专属数据目录与缓存隔离管理服务（docs/adr-014-专属数据目录与缓存隔离.md）：
 * - 汇总专属目录路径与各类缓存占用（更新缓存 + 按插件隔离的缓存）；
 * - 支持一键清理全部缓存、更新缓存或单个插件缓存（绝不动 config/、setting.json、data.json）；
 * - 支持在系统访达中打开白名单目录（不接收任意路径字符串）。
 */
export interface StorageServiceDeps {
  /** undefined 表示自查模式（不碰主人的 ~/.deskmate） */
  home?: DeskmateHome;
  /** 仅用于自查界面展示路径 */
  displayHomeDir: string;
  pluginState: PluginState;
  events: EventHub;
  /** 在系统访达中打开目录：由入口注入 shell.openPath，service 不碰 Electron */
  openDir?(dir: string): Promise<string | undefined> | string | undefined;
}

/** 递归统计目录占用字节数（跳过符号链接，防止循环或越界统计） */
export function dirBytes(dir: string): number {
  let total = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    try {
      if (entry.isDirectory()) total += dirBytes(full);
      else if (entry.isFile()) total += fs.lstatSync(full).size;
    } catch {
      // 文件刚被删掉：忽略
    }
  }
  return total;
}

/** 清空目录里的全部子项，但保留目录本身 */
function emptyDir(dir: string): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    fs.rmSync(path.join(dir, entry.name), { recursive: true, force: true });
  }
}

export class StorageService {
  private readonly d: StorageServiceDeps;

  constructor(deps: StorageServiceDeps) {
    this.d = deps;
  }

  summary(): StorageSummary {
    const home = this.d.home;
    if (!home) {
      return {
        homeDir: this.d.displayHomeDir,
        updatesCacheBytes: 0,
        pluginsCache: [],
        totalCacheBytes: 0,
      };
    }
    this.d.pluginState.flush();
    const updatesCacheBytes = dirBytes(home.updatesCacheDir);
    const pluginsCache: PluginCacheUsage[] = [];
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(home.pluginsCacheDir, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      if (!PLUGIN_ID.test(entry.name)) continue;
      const bytes = dirBytes(path.join(home.pluginsCacheDir, entry.name));
      if (bytes > 0) pluginsCache.push({ id: entry.name, bytes });
    }
    pluginsCache.sort((a, b) => b.bytes - a.bytes || a.id.localeCompare(b.id));
    const pluginTotal = pluginsCache.reduce((sum, p) => sum + p.bytes, 0);
    return {
      homeDir: home.root,
      updatesCacheBytes,
      pluginsCache,
      totalCacheBytes: updatesCacheBytes + pluginTotal,
    };
  }

  clearCache(input: ClearCacheInput): StorageSummary {
    const home = this.d.home;
    if (input.scope === "updates") {
      if (home) emptyDir(home.updatesCacheDir);
    } else if (input.scope === "plugin") {
      this.d.pluginState.clearCache(input.pluginId);
    } else {
      if (home) emptyDir(home.updatesCacheDir);
      this.d.pluginState.clearAllCaches();
      if (home) emptyDir(home.pluginsCacheDir);
    }
    const next = this.summary();
    this.d.events.publish("storage.changed", next);
    return next;
  }

  async openPath(input: OpenStorageInput): Promise<{ path: string }> {
    const home = this.d.home;
    if (!home) return { path: this.d.displayHomeDir };
    ensureHomeDirs(home);
    let targetDir: string;
    switch (input.target) {
      case "home":
        targetDir = home.root;
        break;
      case "plugins":
        targetDir = home.pluginsDir;
        break;
      case "cache":
        targetDir = home.cacheDir;
        break;
      case "pluginState":
        targetDir = pluginStateDir(home, input.pluginId);
        fs.mkdirSync(targetDir, { recursive: true });
        break;
      case "pluginCache":
        targetDir = pluginCacheDir(home, input.pluginId);
        fs.mkdirSync(targetDir, { recursive: true });
        break;
    }
    const err = await this.d.openDir?.(targetDir);
    if (typeof err === "string" && err.length > 0) {
      throw new ApiError(ERRORS.internal);
    }
    return { path: targetDir };
  }
}
