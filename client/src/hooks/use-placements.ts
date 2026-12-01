import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import type { Place, Placement } from "../../../server/src/contract/placements.ts";
import { getPlacements, savePlacements } from "../api/placements.ts";
import { qk } from "../lib/query-keys.ts";

/**
 * 某一处（首页、灵动岛）的摆法。改的时候先按本地的画（拖完立刻落位），同时交给主进程存；
 * 回来的为准。别的窗口改的经推送 placements.changed 写进缓存（useEvents）。
 * 没存过就用 fallback（默认摆法）。
 */
export function usePlacements(
  place: Place,
  fallback: readonly Placement[],
): { items: readonly Placement[]; save(items: readonly Placement[]): void } {
  const queryClient = useQueryClient();
  const key = qk.placements(place);
  const { data } = useQuery({
    queryKey: key,
    queryFn: () => getPlacements(place),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const save = useCallback(
    (items: readonly Placement[]) => {
      queryClient.setQueryData(key, items);
      savePlacements(place, items).then(
        (saved) => queryClient.setQueryData(key, saved),
        () => void queryClient.invalidateQueries({ queryKey: key }),
      );
    },
    [queryClient, place, key],
  );
  return { items: data ?? fallback, save };
}
