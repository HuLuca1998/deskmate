import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { CodexPatch, CodexView } from "../../../server/src/contract/codex.ts";
import { getCodex, updateCodexApiKey, updateCodexConfig } from "../api/codex.ts";
import { qk } from "../lib/query-keys.ts";
import { useAction } from "./use-action.ts";

/**
 * Codex 设置的数据：打开时取一次（主人可能在终端里改过文件，所以不久留），
 * 改完回来的整份写进缓存；别的窗口靠推送 codex.changed 跟上。
 */
export function useCodex() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: qk.codex, queryFn: getCodex, staleTime: 0 });
  const put = (next: CodexView) => {
    queryClient.setQueryData(qk.codex, next);
    return next;
  };
  const save = useAction(async (patch: CodexPatch) => put(await updateCodexConfig(patch)));
  const setApiKey = useAction(async (key: string | null) => put(await updateCodexApiKey(key)));
  return {
    codex: query.data,
    loading: query.isPending,
    failed: query.isError,
    retrying: query.isFetching,
    reload: () => query.refetch(),
    save,
    setApiKey,
  };
}
