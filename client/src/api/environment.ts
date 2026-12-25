import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import {
  type EnvironmentView,
  type JobRequest,
  type JobView,
  readEnvironment,
  readJobs,
  type ToolId,
} from "../../../server/src/contract/environment.ts";
import { request } from "../lib/http.ts";

/** 「环境」（adr-018）：本机依赖、每一份、选用哪份、安装和更新的任务 */

function view(raw: unknown): EnvironmentView {
  const got = readEnvironment(raw);
  if (!got) throw new Error("server returned malformed environment");
  return got;
}

export const getEnvironment = async () => view(await request(ROUTES.environmentGet));
/** 重扫整台机器并查新版本：要起主人的 shell、问 brew 和 npm 源，比别的接口慢得多 */
export const checkEnvironment = async () => view(await request(ROUTES.environmentCheck, { timeoutMs: 90_000 }));

export const updateChoice = async (tool: ToolId, path: string | null) =>
  view(await request(ROUTES.environmentUpdateChoice, { body: { tool, path } }));

/** 只算要跑的命令给主人看（同一份 jobs 再交给 runJobs 才真跑） */
export async function planJobs(jobs: JobRequest[]): Promise<JobView[]> {
  const got = readJobs(await request(ROUTES.environmentPlanJobs, { body: { jobs } }));
  if (!got) throw new Error("server returned malformed job plan");
  return got;
}

export const runJobs = async (jobs: JobRequest[]) => view(await request(ROUTES.environmentRunJobs, { body: { jobs } }));
export const cancelJob = async (id: string) => view(await request(ROUTES.environmentCancelJob, { body: { id } }));
export const openTerminal = async (tool: ToolId, action: "install" | "login") =>
  view(await request(ROUTES.environmentOpenTerminal, { body: { tool, action } }));
export const deleteTool = async (tool: ToolId) => view(await request(ROUTES.environmentDeleteTool, { body: { tool } }));
