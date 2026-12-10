import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import type { PushAction, PushPreview } from "../../../server/src/contract/workspace-push.ts";
import { answerPush, listPushes } from "../api/workspace.ts";
import { qk } from "../lib/query-keys.ts";
import { useAction } from "./use-action.ts";

const NONE: readonly PushPreview[] = [];

/**
 * 推送确认框的数据（docs/adr-025-Git写操作第一批.md §3）：启动和重连时经 listPushes 取还在等的，
 * 平时由推送事件增减（hooks/use-events.ts）。框长什么样是 components/workspace 的事，这里只交数据和「主人点了」。
 */
export function useWorkspacePushes(): {
  pending: readonly PushPreview[];
  answer: { run(requestId: string, action: PushAction): Promise<boolean | undefined>; pending: boolean };
} {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: qk.workspacePushes,
    queryFn: listPushes,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const answer = useAction(
    useCallback(
      async (requestId: string, action: PushAction) => {
        await answerPush(requestId, action);
        // 先就地收掉，随后宿主推来的 workspace.pushClosed 幂等对齐
        queryClient.setQueryData<PushPreview[]>(qk.workspacePushes, (prev) =>
          (prev ?? []).filter((p) => p.requestId !== requestId),
        );
        return true;
      },
      [queryClient],
    ),
  );
  return { pending: data ?? NONE, answer };
}
