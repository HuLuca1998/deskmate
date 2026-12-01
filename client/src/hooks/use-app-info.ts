import { useQuery } from "@tanstack/react-query";
import type { AppInfo } from "../../../server/src/contract/checks.ts";
import { getAppInfo } from "../api/app.ts";
import { qk } from "../lib/query-keys.ts";

/** 主人是谁、app 是哪一版（左下角的主人菜单用） */
export function useAppInfo(): AppInfo | undefined {
  return useQuery({ queryKey: qk.appInfo, queryFn: getAppInfo, staleTime: Number.POSITIVE_INFINITY }).data;
}
