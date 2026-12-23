import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { AgentSettings, SetAgentDefault } from "../../../server/src/contract/chat/agents.ts";
import type { AgentId } from "../../../server/src/contract/chat/views.ts";
import { listAgentSettings, refreshAgentCatalog, setAgentDefault } from "../api/agents.ts";
import { qk } from "../lib/query-keys.ts";
import { useAction } from "./use-action.ts";

/**
 * 每个 agent 的设置（adr-019）：打开时取一次；拉模型表在服务端后台跑，进度和结果靠推送 agents.changed 跟上。
 * 改完回来的整份写进缓存。
 */
export function useAgentSettings() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: qk.agentSettings, queryFn: listAgentSettings, staleTime: 0 });
  const put = (next: AgentSettings[]) => {
    queryClient.setQueryData(qk.agentSettings, next);
    return next;
  };
  const refresh = useAction(async (agent: AgentId) => put(await refreshAgentCatalog(agent)));
  const setDefault = useAction(async (p: SetAgentDefault) => put(await setAgentDefault(p)));
  return {
    agents: query.data,
    loading: query.isPending,
    failed: query.isError,
    retrying: query.isFetching,
    retry: () => void query.refetch(),
    refresh,
    setDefault,
  };
}
