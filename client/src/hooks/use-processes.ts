import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";
import { listProcesses } from "../api/app.ts";
import { type ProcessRow, type ProcessSample, withCpuPercent } from "../lib/processes.ts";
import { qk } from "../lib/query-keys.ts";

/** 只在用到它的页面开着时取，后台标签页里不取 */
const REFRESH_MS = 3000;

/** 设置「服务」页用：进程表，每 3 秒刷新；CPU 占用按相邻两次采样算，第一次没有 */
export function useProcesses(): { rows: ProcessRow[] | undefined; error: unknown } {
  const prev = useRef<ProcessSample | undefined>(undefined);
  const q = useQuery({
    queryKey: qk.appProcesses,
    queryFn: async () => {
      const next = { at: Date.now(), list: await listProcesses() };
      const rows = withCpuPercent(prev.current, next);
      prev.current = next;
      return rows;
    },
    refetchInterval: REFRESH_MS,
    refetchIntervalInBackground: false,
  });
  return { rows: q.data, error: q.error };
}
