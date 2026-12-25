import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { JobSettings, JobsState, Tier } from "../../../server/src/contract/jobs.ts";
import {
  answerAsk,
  cancelJob,
  closeJob,
  createManager,
  deleteManager,
  getJob,
  getJobs,
  saveJobSettings,
  updateManager,
} from "../api/jobs.ts";
import { qk } from "../lib/query-keys.ts";
import { useAction } from "./use-action.ts";

/**
 * 外部管理者派的活单（adr-036）：打开时取一次，之后 jobs.changed / jobs.event 推送来了就重取（hooks/use-events.ts）。
 * 写操作回的是整张就直接写缓存。
 */
export function useJobs() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: qk.jobs, queryFn: getJobs, staleTime: 0 });
  const put = (next: JobsState) => {
    queryClient.setQueryData(qk.jobs, next);
    return next;
  };
  const refetch = () => void queryClient.invalidateQueries({ queryKey: qk.jobs });
  const connect = useAction(async (p: { projectId: string; ceiling: Tier; label: string }) => {
    const m = await createManager(p);
    refetch();
    return m;
  });
  const setCeiling = useAction(async (p: { id: string; ceiling: Tier }) => {
    const m = await updateManager(p);
    refetch();
    return m;
  });
  const revoke = useAction(async (id: string) => put(await deleteManager(id)));
  const saveSettings = useAction(async (s: JobSettings) => {
    await saveJobSettings(s);
    refetch();
    return s;
  });
  const answer = useAction(async (p: { job: string; ask: string; decision: string }) => put(await answerAsk(p)));
  const stop = useAction(async (p: { job: string; mode: "graceful" | "now" }) => put(await cancelJob(p)));
  const close = useAction(async (job: string) => put(await closeJob(job)));
  return {
    state: query.data,
    loading: query.isPending,
    failed: query.isError,
    retrying: query.isFetching,
    retry: () => void query.refetch(),
    connect,
    setCeiling,
    revoke,
    saveSettings,
    answer,
    stop,
    close,
  };
}

/** 一路活的详情（展开时才取） */
export function useJob(id: string | undefined) {
  return useQuery({
    queryKey: qk.job(id ?? ""),
    queryFn: () => getJob(id ?? ""),
    enabled: id !== undefined,
    staleTime: 0,
  });
}
