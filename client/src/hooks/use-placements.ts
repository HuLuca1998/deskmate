import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import type { Place, Placement } from "../../../server/src/contract/placements.ts";
import { getPlacements, savePlacements } from "../api/placements.ts";
import { qk } from "../lib/query-keys.ts";
import { notifySaveFailed } from "../lib/save-failed.ts";

/**
 * 某一处（首页、灵动岛）的摆法。改的时候先按本地的画（拖完立刻落位），同时交给主进程存；
 * 回来的为准。别的窗口改的经推送 placements.changed 写进缓存（useEvents）。
 * 没存过就用 fallback（默认摆法）。
 */

/** 只有真的取到过（含「没存过」这个明确的答复）才许存 */
export const canSavePlacements = (loaded: boolean): boolean => loaded;

export function usePlacements(
  place: Place,
  fallback: readonly Placement[],
): { items: readonly Placement[]; save(items: readonly Placement[]): void } {
  const queryClient = useQueryClient();
  const key = qk.placements(place);
  const { data, isSuccess } = useQuery({
    queryKey: key,
    queryFn: () => getPlacements(place),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const save = useCallback(
    (items: readonly Placement[]) => {
      // 真的摆法还没取到（还在取、取失败、回来的认不出）时画的是默认摆法：这时候存，就是拿默认摆法盖掉主人原来的。
      // 不存，改成再取一次
      if (!canSavePlacements(isSuccess)) {
        void queryClient.invalidateQueries({ queryKey: key });
        return;
      }
      queryClient.setQueryData(key, items);
      savePlacements(place, items).then(
        (saved) => queryClient.setQueryData(key, saved),
        () => {
          // 没存上：说一声并重取，格子会回到存着的那份摆法（以前是不声不响地自己跳回去）
          notifySaveFailed();
          void queryClient.invalidateQueries({ queryKey: key });
        },
      );
    },
    [queryClient, place, key, isSuccess],
  );
  return { items: data ?? fallback, save };
}
