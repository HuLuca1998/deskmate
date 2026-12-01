import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { getEditing, setEditing } from "../api/ui.ts";
import { qk } from "../lib/query-keys.ts";

/** 在不在编辑（product.md 第 48 条）。状态在主进程：进出编辑时它开关组件库窗口、让岛一直展开 */
export function useEditing(): { editing: boolean; setEditing(editing: boolean): void } {
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: qk.editing, queryFn: getEditing, staleTime: Number.POSITIVE_INFINITY });
  const set = useCallback(
    (next: boolean) => {
      queryClient.setQueryData(qk.editing, next);
      setEditing(next).then(
        (saved) => queryClient.setQueryData(qk.editing, saved),
        () => void queryClient.invalidateQueries({ queryKey: qk.editing }),
      );
    },
    [queryClient],
  );
  return { editing: data ?? false, setEditing: set };
}
