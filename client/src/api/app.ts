import { ERRORS } from "../../../server/src/contract/api/errors.ts";
import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import { type AppInfo, readAppInfo } from "../../../server/src/contract/checks.ts";
import { type ProcessView, readProcesses } from "../../../server/src/contract/processes.ts";
import { ApiError, request } from "../lib/http.ts";

/** app 模块的接口。回来的数据当外来的，查过才用 */
export async function getAppInfo(): Promise<AppInfo> {
  const info = readAppInfo(await request(ROUTES.appGetInfo));
  if (!info) throw new ApiError(ERRORS.offline.code, ERRORS.offline.key);
  return info;
}

/** Deskmate 起着的进程：本体、agent、MCP 下游、插件后台；内存和 CPU 是问的那一刻量的 */
export async function listProcesses(): Promise<ProcessView[]> {
  return readProcesses(await request(ROUTES.appListProcesses));
}
