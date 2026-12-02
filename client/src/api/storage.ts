import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import {
  type ClearCacheInput,
  type OpenStorageInput,
  readStorageSummary,
  type StorageSummary,
} from "../../../server/src/contract/storage.ts";
import { request } from "../lib/http.ts";

/** 取专属目录路径与各类缓存占用（docs/adr-014） */
export async function getStorageSummary(): Promise<StorageSummary> {
  const got = readStorageSummary(await request(ROUTES.storageGetSummary));
  if (!got) throw new Error("server returned malformed storage summary");
  return got;
}

/** 清理全部、更新或单个插件的隔离缓存；不动配置与业务数据 */
export async function clearStorageCache(input: ClearCacheInput): Promise<StorageSummary> {
  const got = readStorageSummary(await request(ROUTES.storageClearCache, { body: input }));
  if (!got) throw new Error("server returned malformed storage summary");
  return got;
}

/** 在系统访达中打开白名单目录 */
export async function openStoragePath(input: OpenStorageInput): Promise<{ path: string }> {
  const raw = (await request(ROUTES.storageOpenPath, { body: input })) as Record<string, unknown> | null;
  return { path: typeof raw?.path === "string" ? raw.path : "" };
}
