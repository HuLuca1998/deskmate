import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Goal } from "../../../server/src/contract/chat/goal.ts";
import type { RolesView } from "../../../server/src/contract/chat/roles.ts";
import {
  deleteRole,
  type GoalAction,
  type GoalDraft,
  getGoal,
  getTaskTree,
  listRoles,
  type RoleDraft,
  rateCall,
  saveGoal,
  saveRole,
  updateGoal,
} from "../api/dispatch.ts";
import { qk } from "../lib/query-keys.ts";
import { useAction } from "./use-action.ts";

/**
 * 派子 agent 那一套的数据（adr-026）。三个 hook 都是「打开时取一次，之后靠推送跟上」：
 * roles.changed、goals.changed 直接写缓存，任务树在对话清单、对话元数据、计划变了时作废重取（hooks/use-events.ts）。
 */

/** 子代理菜单：角色、每个角色的次数和平均分、按配置切开的统计、最近的调用 */
export function useRoles() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: qk.roles, queryFn: listRoles, staleTime: 0 });
  const put = (next: RolesView) => {
    queryClient.setQueryData(qk.roles, next);
    return next;
  };
  const save = useAction(async (draft: RoleDraft) => put(await saveRole(draft)));
  const remove = useAction(async (code: string) => put(await deleteRole(code)));
  const rate = useAction(async (p: { id: string; score: number }) => put(await rateCall(p.id, p.score)));
  return {
    view: query.data,
    loading: query.isPending,
    failed: query.isError,
    retrying: query.isFetching,
    retry: () => void query.refetch(),
    save,
    remove,
    rate,
  };
}

/** 一个主对话的目标；没有是 null。session 给 undefined 就不取 */
export function useGoal(session: string | undefined) {
  const queryClient = useQueryClient();
  const key = qk.goal(session ?? "");
  const query = useQuery({
    queryKey: key,
    queryFn: () => getGoal(session ?? ""),
    enabled: session !== undefined,
    staleTime: 0,
  });
  const put = (next: Goal | null) => {
    queryClient.setQueryData(key, next);
    return next;
  };
  const save = useAction(async (draft: Omit<GoalDraft, "session">) =>
    put(await saveGoal({ ...draft, session: session ?? "" })),
  );
  const act = useAction(async (p: { action: GoalAction; note?: string }) =>
    put(await updateGoal(session ?? "", p.action, p.note)),
  );
  return {
    goal: query.data ?? null,
    loading: query.isPending,
    // 没取到 ≠ 没设目标：界面要分开画，不然主人以为没有、新设一个就把原来的盖掉了
    failed: query.isError,
    retrying: query.isFetching,
    retry: () => void query.refetch(),
    save,
    act,
  };
}

/** 一个对话所在的整棵任务树（从主对话起）；id 给 undefined 就不取 */
export function useTaskTree(id: string | undefined) {
  const query = useQuery({
    queryKey: qk.taskTree(id ?? ""),
    queryFn: () => getTaskTree(id ?? ""),
    enabled: id !== undefined,
    staleTime: 0,
  });
  return {
    tree: query.data ?? null,
    loading: query.isPending,
    // 没取到：不能画成「没派过下级」
    failed: query.isError && query.data === undefined,
    retrying: query.isFetching,
    retry: () => void query.refetch(),
  };
}
