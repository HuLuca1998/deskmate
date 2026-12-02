import { PLUGIN_ID } from "./plugins/manifest.ts";

/**
 * 专属数据目录与缓存管理约定（docs/adr-014-专属数据目录与缓存隔离.md）：
 * 跨进程与接口收到的全部对象都当 unknown 逐项检查（硬规矩 4）。
 */
export interface PluginCacheUsage {
  id: string;
  bytes: number;
}

export interface StorageSummary {
  /** 专属数据目录完整路径（例如 /Users/luca/.deskmate） */
  homeDir: string;
  /** 更新安装包缓存字节数（cache/updates） */
  updatesCacheBytes: number;
  /** 各插件隔离缓存占用（cache/plugins/<id>），按字节降序 */
  pluginsCache: PluginCacheUsage[];
  /** 全部可清理缓存总字节数 */
  totalCacheBytes: number;
}

export type ClearCacheInput =
  | { scope: "all" }
  | { scope: "updates" }
  | { scope: "plugin"; pluginId: string };

export type OpenStorageInput =
  | { target: "home" | "plugins" | "cache" }
  | { target: "pluginState" | "pluginCache"; pluginId: string };

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function nonNegInt(value: unknown): number | undefined {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= Number.MAX_SAFE_INTEGER
    ? value
    : undefined;
}

export function readStorageSummary(raw: unknown): StorageSummary | undefined {
  const r = record(raw);
  if (!r) return undefined;
  if (
    typeof r.homeDir !== "string" ||
    r.homeDir.length === 0 ||
    r.homeDir.length > 500
  )
    return undefined;
  const updatesCacheBytes = nonNegInt(r.updatesCacheBytes);
  const totalCacheBytes = nonNegInt(r.totalCacheBytes);
  if (updatesCacheBytes === undefined || totalCacheBytes === undefined)
    return undefined;
  if (!Array.isArray(r.pluginsCache) || r.pluginsCache.length > 256)
    return undefined;
  const pluginsCache: PluginCacheUsage[] = [];
  for (const item of r.pluginsCache) {
    const p = record(item);
    const bytes = nonNegInt(p?.bytes);
    if (
      !p ||
      typeof p.id !== "string" ||
      !PLUGIN_ID.test(p.id) ||
      bytes === undefined
    )
      return undefined;
    pluginsCache.push({ id: p.id, bytes });
  }
  return {
    homeDir: r.homeDir,
    updatesCacheBytes,
    pluginsCache,
    totalCacheBytes,
  };
}

export function readClearCache(raw: unknown): ClearCacheInput | undefined {
  const r = record(raw);
  if (!r) return undefined;
  if (r.scope === "all" || r.scope === "updates") return { scope: r.scope };
  if (
    r.scope === "plugin" &&
    typeof r.pluginId === "string" &&
    PLUGIN_ID.test(r.pluginId)
  ) {
    return { scope: "plugin", pluginId: r.pluginId };
  }
  return undefined;
}

export function readOpenStorage(raw: unknown): OpenStorageInput | undefined {
  const r = record(raw);
  if (!r) return undefined;
  if (r.target === "home" || r.target === "plugins" || r.target === "cache") {
    return { target: r.target };
  }
  if (
    (r.target === "pluginState" || r.target === "pluginCache") &&
    typeof r.pluginId === "string" &&
    PLUGIN_ID.test(r.pluginId)
  ) {
    return { target: r.target, pluginId: r.pluginId };
  }
  return undefined;
}
