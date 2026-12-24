import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { EnvironmentView, JobRequest, ToolId } from "../../../server/src/contract/environment.ts";
import {
  cancelJob,
  checkEnvironment,
  deleteTool,
  getEnvironment,
  openTerminal,
  planJobs,
  runJobs,
  updateChoice,
} from "../api/environment.ts";
import { qk } from "../lib/query-keys.ts";
import { useAction } from "./use-action.ts";

/**
 * 「环境」的数据：首次取一次，之后靠推送 environment.changed 写缓存（任务的进度也在里面）。
 * 写操作都走 useAction，回来的整份状态直接写进缓存。
 */
export function useEnvironment() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: qk.envTools, queryFn: getEnvironment, staleTime: 60_000 });
  const put = (next: EnvironmentView | undefined) => {
    if (next) queryClient.setQueryData(qk.envTools, next);
    return next;
  };
  const check = useAction(async () => put(await checkEnvironment()));
  const choose = useAction(async (tool: ToolId, path: string | null) => put(await updateChoice(tool, path)));
  const plan = useAction((jobs: JobRequest[]) => planJobs(jobs));
  const run = useAction(async (jobs: JobRequest[]) => put(await runJobs(jobs)));
  const cancel = useAction(async (id: string) => put(await cancelJob(id)));
  const terminal = useAction(async (tool: ToolId, action: "install" | "login") =>
    put(await openTerminal(tool, action)),
  );
  const remove = useAction(async (tool: ToolId) => put(await deleteTool(tool)));
  return {
    env: query.data,
    // 没取到：环境页要明说，不能照默认值画成「已读到你的终端环境」加一排永远不结束的骨架
    failed: query.isError && query.data === undefined,
    retrying: query.isFetching,
    retry: () => void query.refetch(),
    check,
    choose,
    plan,
    run,
    cancel,
    terminal,
    remove,
  };
}
