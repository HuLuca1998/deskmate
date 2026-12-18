import {
  arr,
  bool,
  int,
  lit,
  nullable,
  num,
  type Out,
  obj,
  opt,
  str,
} from "./chat/shape.ts";

/**
 * 外部管理者派活（adr-036）：本机别的 AI（管理者）经 MCP 直属指派子 agent，一路活叫一个活单（job）。
 * 这里是 server、界面、命令行共用的形状和名字；收的一端都过 read*。
 */

/** 权限四档（adr-026 2026-12-11 补记），和 chat/dispatch/access.ts 同一组 */
export const TIERS = ["ask", "edit", "auto", "full"] as const;
export type Tier = (typeof TIERS)[number];

/** 活单现在在干什么（adr-036 §8.1） */
export const JOB_LIFE = [
  "queued",
  "starting",
  "running",
  "needs_input",
  "wrapping",
  "verifying",
  "idle",
  "closed",
] as const;
export type JobLife = (typeof JOB_LIFE)[number];

/** 上一轮怎么收的 */
export const JOB_OUTCOMES = [
  "done",
  "unverified",
  "rejected",
  "blocked",
  "no_report",
  "timed_out",
  "cancelled",
  "interrupted",
  "stalled",
  "failed",
] as const;
export type JobOutcome = (typeof JOB_OUTCOMES)[number];

/** 事件的种类：子 agent 自己报的三种 + Deskmate 报的事实（§7.1） */
export const JOB_EVENT_KINDS = [
  "ask",
  "permission",
  "tell",
  "report",
  "turn_ended",
  "quiet",
  "stalled",
  "violation",
  "deadline_near",
  "deadline_soft",
  "agent_unavailable",
  "agent_recovered",
  "resource_alert",
  "started",
  "context_high",
  "owner_spoke",
  "queued",
  "closed",
] as const;
export type JobEventKind = (typeof JOB_EVENT_KINDS)[number];

/** 一条事件进不进流：wake 叫醒管理者，carry 捎带（下一条叫醒的事件一起给） */
export const JOB_EVENT_LEVELS = ["wake", "carry"] as const;

/** 流里一行的上限：Claude Code 的监视一条通知超过 500 字符会截断（adr-036 附录） */
export const EVENT_LINE_MAX = 480;

const tier = lit(TIERS);

export const readJobEvent = obj({
  seq: int,
  at: num,
  manager: str(64),
  job: str(64),
  label: str(80),
  kind: lit(JOB_EVENT_KINDS),
  level: lit(JOB_EVENT_LEVELS),
  line: str(EVENT_LINE_MAX + 20),
});
export type JobEvent = Out<typeof readJobEvent>;

export const readAskView = obj({
  id: str(16),
  kind: lit(["question", "permission"] as const),
  question: str(400),
  options: (v: unknown) => arr(str(300), 8)(v) ?? [],
  recommend: opt(str(400)),
  fallback: opt(str(400)),
  noDefault: opt(bool),
  at: num,
  answer: opt(str(2000)),
  answeredAt: opt(num),
  by: opt(lit(["manager", "owner", "default"] as const)),
});
export type AskView = Out<typeof readAskView>;

export const readJobView = obj({
  id: str(64),
  label: str(80),
  manager: str(64),
  projectId: str(100),
  role: str(64),
  agent: str(20),
  title: str(200),
  life: lit(JOB_LIFE),
  outcome: opt(lit(JOB_OUTCOMES)),
  reason: opt(str(500)),
  turn: int,
  session: str(64),
  sessions: (v: unknown) => arr(str(64), 50)(v) ?? [],
  createdAt: num,
  updatedAt: num,
  turnStartedAt: opt(num),
  lastActivityAt: opt(num),
  workedMs: num,
  queuedFor: opt((v: unknown) => arr(str(120), 20)(v)),
  workspace: opt(obj({ dir: str(4000), branch: opt(str(200)) })),
  tier,
  asks: (v: unknown) => arr(readAskView, 100)(v) ?? [],
  summary: opt(str(2000)),
  rated: bool,
  trial: opt(str(64)),
});
export type JobView = Out<typeof readJobView>;

export const readManagerView = obj({
  id: str(64),
  label: str(80),
  projectId: str(100),
  ceiling: tier,
  createdAt: num,
  /** 贴进 Claude Code 的那一段：stdio 桥的命令和令牌 */
  connect: str(8000),
  /** 管理者挂上监视用的命令（deskmate jobs tail） */
  watch: str(4000),
  lastSeenAt: opt(num),
});
export type ManagerView = Out<typeof readManagerView>;

/** 资源池（adr-036 §11）：计数池有容量；编号池发一个不重复的值 */
export const readPool = obj({
  name: str(64),
  kind: lit(["count", "numbered"] as const),
  capacity: opt(int),
  values: opt((v: unknown) => arr(str(64), 200)(v)),
});
export type Pool = Out<typeof readPool>;

export const readRunner = obj({
  name: str(64),
  /** 包一条命令：{cmd} 换成要跑的命令，{workspace} 换成工作区目录 */
  template: str(2000),
});
export type Runner = Out<typeof readRunner>;

export const readJobSettings = obj({
  /** 同时在跑的活单总数 */
  total: int,
  /** 每家 agent 同时几路 */
  perAgent: (v: unknown) =>
    obj({ codex: int, agy: int })(v) ?? { codex: 6, agy: 4 },
  /** 1 分钟负载超过核数的几倍就先不放新的；0 是不看 */
  loadPerCore: num,
  /** 可用内存低于百分之几就先不放新的 */
  minFreeMemPct: num,
  pools: (v: unknown) => arr(readPool, 50)(v) ?? [],
  runners: (v: unknown) => arr(readRunner, 20)(v) ?? [],
  /** 默认时限（秒）：软时限、收尾、多久没动静算安静 */
  softS: int,
  graceS: int,
  quietS: int,
});
export type JobSettings = Out<typeof readJobSettings>;

export const DEFAULT_JOB_SETTINGS: JobSettings = {
  total: 8,
  perAgent: { codex: 6, agy: 4 },
  loadPerCore: 2,
  minFreeMemPct: 8,
  pools: [],
  runners: [],
  softS: 50 * 60,
  graceS: 90,
  quietS: 10 * 60,
};

export const readJobsState = obj({
  managers: (v: unknown) => arr(readManagerView, 50)(v) ?? [],
  jobs: (v: unknown) => arr(readJobView, 500)(v) ?? [],
  settings: (v: unknown) => readJobSettings(v) ?? DEFAULT_JOB_SETTINGS,
  lastSeq: int,
});
export type JobsState = Out<typeof readJobsState>;

/** 推送 jobs.event 的内容 */
export const readJobEventPush = nullable(readJobEvent);
