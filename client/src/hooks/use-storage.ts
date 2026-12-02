import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ClearCacheInput, OpenStorageInput, StorageSummary } from "../../../server/src/contract/storage.ts";
import { clearStorageCache, getStorageSummary, openStoragePath } from "../api/storage.ts";
import { qk } from "../lib/query-keys.ts";
import { useAction } from "./use-action.ts";

/**
 * 专属目录与缓存状态：首次拉取后靠推送 storage.changed 同步；
 * 清理缓存与访达打开走 useAction，统一处理进行中与报错提示（docs/rules/15-api.md §8）。
 */
export function useStorage() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: qk.storage,
    queryFn: getStorageSummary,
    staleTime: 10_000,
  });
  const clear = useAction(async (input: ClearCacheInput) => {
    const next = await clearStorageCache(input);
    queryClient.setQueryData<StorageSummary>(qk.storage, next);
    return next;
  });
  const open = useAction((input: OpenStorageInput) => openStoragePath(input));
  return {
    summary: query.data,
    refreshing: query.isFetching,
    refresh: () => void query.refetch(),
    clear,
    open,
  };
}

/** 格式化字节数为简洁可读尺寸（B / KB / MB / GB） */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const fixed = unit === 0 ? String(Math.round(value)) : value >= 100 ? value.toFixed(0) : value.toFixed(1);
  return `${fixed} ${units[unit]}`;
}
