import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import {
  DEFAULT_JOB_SETTINGS,
  type JobSettings,
  type JobsState,
  readJobsState,
  readManagerView,
  type Tier,
} from "../../../server/src/contract/jobs.ts";
import { request } from "../lib/http.ts";

/** 外部管理者派活在界面这一侧的接口（adr-036）：连接、活单、名额；主人代答、停 */

const EMPTY: JobsState = { managers: [], jobs: [], settings: DEFAULT_JOB_SETTINGS, lastSeq: 0 };
export const jobsOf = (raw: unknown): JobsState => readJobsState(raw) ?? EMPTY;

export const getJobs = async () => jobsOf(await request(ROUTES.jobsGetState));

/** 一路活的详情：状态、三栏结果、现场。形状是给人看的记录，按对象原样收 */
export const getJob = async (job: string) =>
  (await request(ROUTES.jobsGetJob, { query: { job } })) as Record<string, unknown> | null;

export const createManager = async (p: { projectId: string; ceiling: Tier; label: string }) => {
  const m = readManagerView(await request(ROUTES.jobsCreateManager, { body: p }));
  if (!m) throw new Error("bad manager");
  return m;
};
export const updateManager = async (p: { id: string; ceiling?: Tier; label?: string }) =>
  readManagerView(await request(ROUTES.jobsUpdateManager, { body: p }));
export const deleteManager = async (id: string) => jobsOf(await request(ROUTES.jobsDeleteManager, { body: { id } }));
export const saveJobSettings = async (s: JobSettings) => request(ROUTES.jobsSaveSettings, { body: s });
export const answerAsk = async (p: { job: string; ask: string; decision: string }) =>
  jobsOf(await request(ROUTES.jobsAnswerAsk, { body: p }));
export const cancelJob = async (p: { job: string; mode: "graceful" | "now" }) =>
  jobsOf(await request(ROUTES.jobsCancelJob, { body: p }));
export const closeJob = async (job: string) => jobsOf(await request(ROUTES.jobsCloseJob, { body: { job } }));
