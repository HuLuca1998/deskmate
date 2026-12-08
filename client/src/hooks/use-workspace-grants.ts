import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { answerGrant, listGrants, revokeGrant } from "../api/workspace.ts";
import { qk } from "../lib/query-keys.ts";
import {
  applyGrantClosed,
  EMPTY_WORKSPACE_GRANTS,
  type WorkspaceGrant,
  type WorkspaceGrantRequest,
  type WorkspaceGrantsState,
} from "../lib/workspace-grants.ts";
import { useAction } from "./use-action.ts";

/**
 * 工作区授权（docs/adr-020-工作区与工作台.md §3）：
 * 启动和重连时经 listGrants 同步已授权列表与待答卡片；平时由推送事件实时更新。
 */
export function useWorkspaceGrants(): {
  grants: readonly WorkspaceGrant[];
  pending: readonly WorkspaceGrantRequest[];
  answer: {
    run(requestId: string, allow: boolean): Promise<boolean | undefined>;
    pending: boolean;
  };
  revoke: {
    run(plugin: string, project?: string): Promise<boolean | undefined>;
    pending: boolean;
  };
} {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: qk.workspaceGrants,
    queryFn: listGrants,
    staleTime: Number.POSITIVE_INFINITY,
  });

  const answer = useAction(
    useCallback(
      async (requestId: string, allow: boolean) => {
        await answerGrant(requestId, allow);
        // 先就地收卡，随后宿主推来的 workspace.grantClosed / grantsChanged 幂等对齐
        queryClient.setQueryData<WorkspaceGrantsState>(qk.workspaceGrants, (prev) => applyGrantClosed(prev, requestId));
        return true;
      },
      [queryClient],
    ),
  );

  const revoke = useAction(
    useCallback(
      async (plugin: string, project?: string) => {
        await revokeGrant(plugin, project);
        void queryClient.invalidateQueries({ queryKey: qk.workspaceGrants });
        return true;
      },
      [queryClient],
    ),
  );

  const state = data ?? EMPTY_WORKSPACE_GRANTS;
  return {
    grants: state.grants,
    pending: state.pending,
    answer,
    revoke,
  };
}
