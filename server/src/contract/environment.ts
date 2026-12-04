import {
  arr,
  bool,
  isRec,
  lit,
  nullable,
  num,
  type Out,
  obj,
  opt,
  str,
} from "./chat/shape.ts";

/**
 * 「环境」（product.md 第 91 条，adr-018）：本机依赖的状态、每一份、选用哪份、安装和更新的任务。
 * server 发、界面收，形状只在这里写一遍。
 */

export const TOOL_IDS = [
  "brew",
  "node",
  "git",
  "codexAcp",
  "codex",
  "agy",
  "mediaControl",
  "uv",
] as const;
export type ToolId = (typeof TOOL_IDS)[number];

/** 基础 / agent / 功能 / MCP 运行器 */
export const TOOL_GROUPS = ["base", "agent", "feature", "mcp"] as const;
export type ToolGroup = (typeof TOOL_GROUPS)[number];
/** 每项在哪组（server 的依赖表和界面的排版共用） */
export const TOOL_GROUP: Record<ToolId, ToolGroup> = {
  brew: "base",
  node: "base",
  git: "base",
  codexAcp: "agent",
  codex: "agent",
  agy: "agent",
  mediaControl: "feature",
  uv: "mcp",
};

/** 一份是从哪来的：看真实路径认（adr-018 §2） */
export const SOURCES = [
  "brew",
  "npm",
  "deskmate",
  "app",
  "nvm",
  "fnm",
  "volta",
  "asdf",
  "mise",
  "system",
  "other",
] as const;
export type Source = (typeof SOURCES)[number];

export const JOB_ACTIONS = ["install", "update"] as const;
export type JobAction = (typeof JOB_ACTIONS)[number];
export const JOB_STATES = [
  "queued",
  "running",
  "done",
  "failed",
  "cancelled",
] as const;
export type JobState = (typeof JOB_STATES)[number];

const id = str(100);

/** 找到的一份：path 是在 PATH 里看到的位置，real 是解开软链的真实路径（身份） */
const copy = obj({
  path: str(),
  real: str(),
  source: lit(SOURCES),
  /** npm 装的：前缀（更新用同一个前缀的 npm） */
  prefix: opt(str()),
  version: opt(str(100)),
  /** 查到的最新版；比现在的新才给 */
  latest: opt(str(100)),
  updatable: bool,
  removable: bool,
  /** 在 PATH 里（「自动」只会挑在 PATH 里的） */
  onPath: bool,
});
export type ToolCopy = Out<typeof copy>;

const tool = obj({
  id: lit(TOOL_IDS),
  group: lit(TOOL_GROUPS),
  /** 可执行文件名 */
  bin: str(200),
  copies: (raw: unknown) => arr(copy, 50)(raw) ?? [],
  /** 主人固定的那份（真实路径）；没给是「自动」 */
  pinned: opt(str()),
  /** 固定的那份已经不在了：退回自动，界面提示一句 */
  pinnedMissing: bool,
  /** 现在实际用的那份（真实路径） */
  active: opt(str()),
  /** 依赖的别的项（装它之前要先有） */
  needs: (raw: unknown) => arr(lit(TOOL_IDS), 10)(raw) ?? [],
  /** 缺的时候能不能在 app 里装（不能的给 link 或终端命令） */
  installable: bool,
  /** 装不了时的官方下载页 */
  link: opt(str(500)),
  /** 要在终端里由主人自己跑的（装 Homebrew） */
  terminal: bool,
  /** 要登录的：现在登没登 */
  login: opt(lit(["in", "out"] as const)),
});
export type ToolView = Out<typeof tool>;

const job = obj({
  id,
  tool: lit(TOOL_IDS),
  action: lit(JOB_ACTIONS),
  /** 要跑的命令（给主人看的那一行） */
  command: str(4000),
  state: lit(JOB_STATES),
  /** 输出的最后一截 */
  log: str(8000),
  /** 等哪几项先好 */
  after: (raw: unknown) => arr(id, 20)(raw) ?? [],
  /** 更新的是哪一份（真实路径）；装新的没有 */
  copy: opt(str()),
  error: opt(str(2000)),
});
export type JobView = Out<typeof job>;
/** planJobs 的回答：算出来的几项（都还是 queued） */
export const readJobs = (raw: unknown): JobView[] | undefined =>
  arr(job, 100)(raw);

export const readEnvironment = obj({
  tools: (raw: unknown) => arr(tool, 50)(raw) ?? [],
  jobs: (raw: unknown) => arr(job, 100)(raw) ?? [],
  /** 读主人 shell 的结果：读到了没有、哪个 shell */
  shell: obj({ ok: bool, path: str(500) }),
  /** 上次查新版本的时间 */
  checkedAt: opt(num),
  /** 正在扫描或查新版本 */
  checking: bool,
});
export type EnvironmentView = Out<typeof readEnvironment>;

/** 要装或更新的一项：更新时给要更新的那一份（真实路径） */
const jobRequest = obj({
  tool: lit(TOOL_IDS),
  action: lit(JOB_ACTIONS),
  copy: opt(str()),
});
export type JobRequest = Out<typeof jobRequest>;

/** planJobs / runJobs 的输入：1～20 项 */
export function readJobRequests(raw: unknown): JobRequest[] | undefined {
  if (!isRec(raw)) return undefined;
  const list = arr(jobRequest, 20, true)(raw.jobs);
  return list && list.length > 0 ? list : undefined;
}

/** updateChoice 的输入：path 为 null 是改回自动 */
export const readChoice = obj({ tool: lit(TOOL_IDS), path: nullable(str()) });
/** openTerminal：表里写好的哪条命令 */
export const readTerminal = obj({
  tool: lit(TOOL_IDS),
  action: lit(["install", "login"] as const),
});
export const readToolRef = obj({ tool: lit(TOOL_IDS) });
export const readJobRef = obj({ id });
