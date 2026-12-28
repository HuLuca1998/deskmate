import {
  arr,
  bool,
  dict,
  int,
  isRec,
  lit,
  num,
  obj,
  opt,
  str,
} from "../../contract/chat/shape.ts";
import { AGENT_IDS, type AgentId } from "../../contract/chat/views.ts";
import {
  JOB_LIFE,
  JOB_OUTCOMES,
  type JobLife,
  type JobOutcome,
  TIERS,
  type Tier,
} from "../../contract/jobs.ts";

/**
 * 活单存盘里的样子（adr-036 §4、§8）。存盘读回来逐项检查（硬规矩 4）：坏的一条丢掉，不连累别的。
 * 嵌套的报告、现场清单只是给人和管理者看的记录，检查到「是对象 / 是字符串数组」为止。
 */

export interface Manager {
  id: string;
  token: string;
  label: string;
  projectId: string;
  ceiling: Tier;
  createdAt: number;
  lastSeenAt?: number;
  /** jobs__wait 上次给到第几条事件：没带游标来等时从这里接着给（跟着存盘，重启后不跳过没取走的） */
  waitCursor?: number;
}

export interface Ask {
  id: string;
  kind: "question" | "permission";
  question: string;
  options: string[];
  recommend?: string;
  fallback?: string;
  noDefault?: boolean;
  at: number;
  answer?: string;
  answeredAt?: number;
  by?: "manager" | "owner" | "default";
  /** 提醒过几次（到了就升给主人） */
  nudged?: number;
}

export interface ReportItem {
  criterion: string;
  status: "done" | "partial" | "not_done";
  evidence?: string;
}

export interface Report {
  at: number;
  turn: number;
  summary: string;
  items: ReportItem[];
  unfinished: string[];
  decisions: string[];
  forLead: string[];
}

export interface Perms {
  tier: Tier;
  write: string[];
  network: boolean;
  browser: boolean;
  commit: "agent" | "system" | "no";
  push: boolean;
  denyCommands: string[];
}

export interface Limits {
  softS: number;
  graceS: number;
  minWorkS: number;
}

export interface Check {
  name: string;
  cmd: string;
  on?: string;
  baseline: boolean;
  timeoutS: number;
}

export interface Acceptance {
  checks: Check[];
  items: string[];
  requireCommit: boolean;
  autoContinue: number;
}

export interface ResourceAsk {
  pools: { pool: string; units: number }[];
  locks: string[];
  numbered: string[];
  when: "turn" | "job";
}

export interface Lease {
  kind: "pool" | "lock" | "numbered";
  name: string;
  units?: number;
  value?: string;
  when: "turn" | "job";
}

export interface Charter {
  goal?: string;
  doneWhen: string[];
  scope: string[];
  decide: string[];
  tellAfter: string[];
  askFirst: string[];
  language: "en" | "zh";
}

export interface Rating {
  at: number;
  dims: Record<string, number>;
  score: number;
  taskType: string;
  reason: string;
}

export interface Service {
  name: string;
  command: string;
  port?: number;
  pid?: number;
  state: "starting" | "running" | "exited";
  detail?: string;
}

export interface Job {
  id: string;
  label: string;
  manager: string;
  projectId: string;
  role: string;
  agent: AgentId;
  title: string;
  task: string;
  charter?: Charter;
  perms: Perms;
  limits: Limits;
  acceptance?: Acceptance;
  resources?: ResourceAsk;
  cleanup: string[];
  ruleSets: string[];
  rulesText?: string;
  trial?: string;
  priority: number;
  sessions: string[];
  workspace?: { dir: string; branch?: string; base?: string; own: boolean };
  /** 派活时要的是项目目录本身（workspace=shared），不开 worktree */
  shared?: boolean;
  life: JobLife;
  outcome?: JobOutcome;
  reason?: string;
  turn: number;
  createdAt: number;
  updatedAt: number;
  turnStartedAt?: number;
  lastActivityAt?: number;
  workedMs: number;
  closedAt?: number;
  asks: Ask[];
  /** 提过多少条请求（只增）：请求的编号从它来 */
  askSeq?: number;
  report?: Report;
  checks?: Record<string, unknown>[];
  observed?: Record<string, unknown>;
  scene?: Record<string, unknown>;
  leases: Lease[];
  queuedFor?: string[];
  violations: string[];
  tells: number;
  autoLeft: number;
  nudges: number;
  rating?: Rating;
  services: Service[];
  /** 这一轮的软时限、硬时限（绝对时间） */
  softAt?: number;
  hardAt?: number;
  /** 等着发给它的话，先排的在前（queue.ts）：跟着活单存盘，重启后还在 */
  pending?: string[];
}

const strs =
  (max: number, len = 2000) =>
  (v: unknown) =>
    arr(str(len), max)(v) ?? [];
const rec = (v: unknown) => (isRec(v) ? v : undefined);

const readManager = obj({
  id: str(64),
  token: str(200),
  label: str(80),
  projectId: str(100),
  ceiling: lit(TIERS),
  createdAt: num,
  lastSeenAt: opt(num),
  waitCursor: opt(int),
});

const readAsk = obj({
  id: str(16),
  kind: lit(["question", "permission"] as const),
  question: str(400),
  options: strs(8, 300),
  recommend: opt(str(400)),
  fallback: opt(str(400)),
  noDefault: opt(bool),
  at: num,
  answer: opt(str(2000)),
  answeredAt: opt(num),
  by: opt(lit(["manager", "owner", "default"] as const)),
  nudged: opt(int),
});

const readItem = obj({
  criterion: str(400),
  status: lit(["done", "partial", "not_done"] as const),
  evidence: opt(str(1000)),
});

const readReport = obj({
  at: num,
  turn: int,
  summary: str(4000),
  items: (v: unknown) => arr(readItem, 100)(v) ?? [],
  unfinished: strs(50),
  decisions: strs(50),
  forLead: strs(50),
});

const readPerms = obj({
  tier: lit(TIERS),
  write: strs(50, 4000),
  network: bool,
  browser: bool,
  commit: lit(["agent", "system", "no"] as const),
  push: bool,
  denyCommands: strs(50, 200),
});

const readLimits = obj({ softS: int, graceS: int, minWorkS: int });

const readAcceptance = obj({
  checks: (v: unknown) =>
    arr(
      obj({
        name: str(64),
        cmd: str(4000),
        on: opt(str(64)),
        baseline: bool,
        timeoutS: int,
      }),
      20,
    )(v) ?? [],
  items: strs(100, 200),
  requireCommit: bool,
  autoContinue: int,
});

const readResources = obj({
  pools: (v: unknown) => arr(obj({ pool: str(64), units: int }), 20)(v) ?? [],
  locks: strs(20, 120),
  numbered: strs(20, 64),
  when: lit(["turn", "job"] as const),
});

const readLease = obj({
  kind: lit(["pool", "lock", "numbered"] as const),
  name: str(120),
  units: opt(int),
  value: opt(str(64)),
  when: lit(["turn", "job"] as const),
});

const readCharter = obj({
  goal: opt(str(4000)),
  doneWhen: strs(50, 1000),
  scope: strs(50, 1000),
  decide: strs(30, 400),
  tellAfter: strs(30, 400),
  askFirst: strs(30, 400),
  language: lit(["en", "zh"] as const),
});

const readRating = obj({
  at: num,
  dims: (v: unknown) => dict(int)(v) ?? {},
  score: int,
  taskType: str(200),
  reason: str(1000),
});

const readService = obj({
  name: str(64),
  command: str(4000),
  port: opt(int),
  pid: opt(int),
  state: lit(["starting", "running", "exited"] as const),
  detail: opt(str(1000)),
});

const readJobRaw = obj({
  id: str(64),
  label: str(80),
  manager: str(64),
  projectId: str(100),
  role: str(64),
  agent: lit(AGENT_IDS),
  title: str(200),
  task: str(100_000),
  charter: opt(readCharter),
  perms: readPerms,
  limits: readLimits,
  acceptance: opt(readAcceptance),
  resources: opt(readResources),
  cleanup: strs(20, 4000),
  ruleSets: strs(20, 64),
  rulesText: opt(str(50_000)),
  trial: opt(str(64)),
  priority: int,
  sessions: strs(50, 64),
  shared: opt(bool),
  workspace: opt(
    obj({
      dir: str(4000),
      branch: opt(str(200)),
      base: opt(str(64)),
      own: bool,
    }),
  ),
  life: lit(JOB_LIFE),
  outcome: opt(lit(JOB_OUTCOMES)),
  reason: opt(str(2000)),
  turn: int,
  createdAt: num,
  updatedAt: num,
  turnStartedAt: opt(num),
  lastActivityAt: opt(num),
  workedMs: num,
  closedAt: opt(num),
  asks: (v: unknown) => arr(readAsk, 200)(v) ?? [],
  askSeq: opt(int),
  report: opt(readReport),
  checks: opt((v: unknown) => arr(rec, 20)(v)),
  observed: opt(rec),
  scene: opt(rec),
  leases: (v: unknown) => arr(readLease, 50)(v) ?? [],
  queuedFor: opt(strs(20, 120)),
  violations: strs(50, 1000),
  tells: int,
  autoLeft: int,
  nudges: int,
  rating: opt(readRating),
  services: (v: unknown) => arr(readService, 20)(v) ?? [],
  softAt: opt(num),
  hardAt: opt(num),
  // 一句最长是管理者一次发的 10 万字加信封、任务书；读不回来的那一句丢掉，不连累整张活单
  pending: opt((v: unknown) => arr(str(400_000), 100)(v)),
});

export function readJob(v: unknown): Job | undefined {
  const j = readJobRaw(v);
  if (!j) return undefined;
  return j as Job;
}

export const readManagers = (v: unknown): Manager[] =>
  (arr(readManager, 50)(v) ?? []) as Manager[];

export const readJobs = (v: unknown): Job[] =>
  Array.isArray(v)
    ? v.map(readJob).filter((j): j is Job => j !== undefined)
    : [];

/** 一轮算不算活着（还在干、或者在等它停下来） */
export const isLive = (life: JobLife) =>
  life === "starting" ||
  life === "running" ||
  life === "needs_input" ||
  life === "wrapping" ||
  life === "verifying";

export const currentSession = (j: Job): string =>
  j.sessions[j.sessions.length - 1] ?? "";
