import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import type { McpView } from "../../../server/src/contract/mcp.ts";
import {
  addMcpConfig,
  addMcpServer,
  deleteMcpServer,
  listMcp,
  restartMcpServer,
  updateMcpSecret,
  updateMcpServer,
  updateMcpTool,
} from "../api/mcp.ts";
import { qk } from "../lib/query-keys.ts";
import { useAction } from "./use-action.ts";

/**
 * MCP 登记表（docs/adr-016-MCP集中管理.md）。别处改的（命令行、插件开关、服务启动出错）经推送 mcp.changed
 * 整张写进缓存（hooks/use-events.ts）。取一次会顺带把开着、还没连过的服务连上，好列出工具。
 */
export function useMcp(): { view: McpView | undefined; failed: boolean; retrying: boolean; retry(): void } {
  const query = useQuery({ queryKey: qk.mcp, queryFn: listMcp, staleTime: Number.POSITIVE_INFINITY });
  // 没取到要和「还在取」分开：不然登记表那里一直转圈，主人看不出是出错了
  return {
    view: query.data,
    failed: query.isError && query.data === undefined,
    retrying: query.isFetching,
    retry: () => void query.refetch(),
  };
}

/** 写操作：失败由 useAction 提示；成功回的整张表直接写进缓存 */
export function useMcpActions() {
  const queryClient = useQueryClient();
  const save = useCallback(
    (v: McpView | undefined) => {
      if (v) queryClient.setQueryData(qk.mcp, v);
      return v;
    },
    [queryClient],
  );
  type Args<F> = F extends (...a: infer A) => unknown ? A : never;
  const addConfig = useAction(useCallback((...a: Args<typeof addMcpConfig>) => addMcpConfig(...a).then(save), [save]));
  const addServer = useAction(useCallback((...a: Args<typeof addMcpServer>) => addMcpServer(...a).then(save), [save]));
  const updateServer = useAction(
    useCallback((...a: Args<typeof updateMcpServer>) => updateMcpServer(...a).then(save), [save]),
  );
  const updateTool = useAction(
    useCallback((...a: Args<typeof updateMcpTool>) => updateMcpTool(...a).then(save), [save]),
  );
  const updateSecret = useAction(
    useCallback((...a: Args<typeof updateMcpSecret>) => updateMcpSecret(...a).then(save), [save]),
  );
  const restart = useAction(
    useCallback((...a: Args<typeof restartMcpServer>) => restartMcpServer(...a).then(save), [save]),
  );
  const remove = useAction(
    useCallback((...a: Args<typeof deleteMcpServer>) => deleteMcpServer(...a).then(save), [save]),
  );
  return { addConfig, addServer, updateServer, updateTool, updateSecret, restart, remove };
}
