import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { UpdateState } from "../../../server/src/contract/update-state.ts";
import { applyUpdate, checkUpdate, discardUpdate, getUpdateState, pauseUpdate } from "../api/update.ts";
import type { UpdateControls } from "../components/settings/sections.ts";
import { qk } from "../lib/query-keys.ts";
import { useAction } from "./use-action.ts";

/**
 * 更新的状态只在 server 里算（adr-006）。先取一份，之后靠推送 update.changed 写进缓存；
 * 叫它做事走 useAction，回来的最新状态也写进缓存。
 */
export function useUpdate(): UpdateControls {
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: qk.update, queryFn: getUpdateState, staleTime: Number.POSITIVE_INFINITY });
  const store = (state: UpdateState | undefined) => {
    if (state) queryClient.setQueryData(qk.update, state);
  };
  const check = useAction(checkUpdate);
  const apply = useAction(applyUpdate);
  const pause = useAction(pauseUpdate);
  const discard = useAction(discardUpdate);
  return {
    state: data,
    check: () => void check.run().then(store),
    apply: () => void apply.run().then(store),
    pause: () => void pause.run().then(store),
    discard: () => void discard.run().then(store),
  };
}
