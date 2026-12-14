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
  // 不拿接口回来的那份写缓存：下载这类事要好一会儿，回来的是「开始下载」那一刻的旧状态，
  // 中间推送已经把「下载失败」写进来了，再写回去就盖成一直「正在下载」（找茬：外壳 #2）。
  // 做完了重新取一次 server 眼下的状态，它说了算。
  const store = (_state: UpdateState | undefined) => {
    void queryClient.invalidateQueries({ queryKey: qk.update });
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

/** 有新版可装吗：主人菜单、设置左栏的小圆点用（找茬外壳 #7）；开发版查到也不算，装不了 */
export function useHasUpdate(): boolean {
  const { data } = useQuery({ queryKey: qk.update, queryFn: getUpdateState, staleTime: Number.POSITIVE_INFINITY });
  return data?.info.hasUpdate === true && data.info.canApply === true;
}
