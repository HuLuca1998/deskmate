import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { getEditing, setEditing } from "../api/ui.ts";
import { editingSync } from "../lib/editing-sync.ts";
import { qk } from "../lib/query-keys.ts";

/** 在不在编辑（product.md 第 48 条）。状态在主进程：进出编辑时它开关组件库窗口、让岛一直展开 */
export function useEditing(): { editing: boolean; setEditing(editing: boolean): void } {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: qk.editing,
    queryFn: async () => {
      const epoch = editingSync.epoch();
      const state = await getEditing();
      return editingSync.acceptFetch(state, epoch, queryClient.getQueryData<boolean>(qk.editing));
    },
    staleTime: Number.POSITIVE_INFINITY,
  });
  const set = useCallback(
    (next: boolean) => {
      editingSync.set(
        next,
        setEditing,
        (value) => queryClient.setQueryData(qk.editing, value),
        () => void queryClient.invalidateQueries({ queryKey: qk.editing }),
      );
    },
    [queryClient],
  );
  return { editing: data ?? false, setEditing: set };
}
