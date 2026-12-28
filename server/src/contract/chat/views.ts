import { readAttachments } from "./attachments.ts";
import { readAskContent, readChatEvent } from "./events.ts";
import {
  arr,
  bool,
  lit,
  num,
  type Out,
  obj,
  opt,
  type Shape,
  str,
} from "./shape.ts";

/**
 * 项目、对话、主人请求在接口和推送里长什么样（adr-017 §9）。形状声明一遍，检查和类型都从它来。
 * 事件本身在 events.ts，叠成界面条目在 fold.ts。
 */

/** 认识的 agent（adr-017 §2）；claude 先不接 */
export const AGENT_IDS = ["codex", "agy"] as const;
export type AgentId = (typeof AGENT_IDS)[number];

/** idle 没进程；starting 起进程、握手、接会话；ready 等主人说话；running 一轮在跑；waiting 有没答的卡片；error 起不来 */
export const SESSION_STATUSES = [
  "idle",
  "starting",
  "ready",
  "running",
  "waiting",
  "error",
] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];
/**
 * 派出去的一路活的结果（adr-026 §3.7），和「会话在干什么」（status）分开：
 * working 在做（含等它自己的下级）；done 交活了；failed 出错；exhausted 撞了上限没做完；stopped 被上级停了
 */
export const JOB_STATES = [
  "working",
  "done",
  "failed",
  "exhausted",
  "stopped",
] as const;
export type JobState = (typeof JOB_STATES)[number];

const id = str(100);
const many =
  <T>(s: Shape<T>) =>
  (raw: unknown) =>
    arr(s)(raw) ?? [];

/**
 * 项目的一条环境变量（adr-031 §2）：只有名字和用途；set 表示主人填过值（值本身接口不给）。
 * 存盘里没有 set，列出来时按加密的那份现算
 */
const projectVar = obj({
  name: str(64),
  purpose: str(500),
  set: opt(bool),
});
/** 项目：本机的一个文件夹（绝对路径）；vars 是给 AI 用的环境变量清单 */
const project = obj({
  id,
  name: str(500),
  path: str(),
  addedAt: num,
  vars: opt(arr(projectVar, 100)),
  /** 主人手动选的基础分支（adr-031 §3）；没有就跟远端的默认分支 */
  base: opt(str(200)),
  /** 新对话开不开独立工作区（product.md 第 147 条，默认开）；只存关掉的 false */
  worktree: opt(bool),
  /** 这台机器没有钥匙串，变量的值是明文存的（纯 Node 起的服务）；只在列出时带，不存 */
  plainSecrets: opt(bool),
  /** 项目的文件夹现在不在这台电脑上（被删、挪走、外接盘没挂上）；列出时现查，只带 true，不存 */
  missing: opt(bool),
});
/** installed：主人的环境里找得到 command */
const agentInfo = obj({
  id: lit(AGENT_IDS),
  name: str(200),
  command: str(500),
  installed: bool,
  /** 本机装的那个 app 里读出来的单色图标（data: 地址，adr-019 §3）；读不到就没有 */
  icon: opt(str(100_000)),
});
const configChoice = obj({
  value: str(500),
  name: str(500),
  description: opt(str(2000)),
});
/** agent 给的一个配置项（模型、模式、思考深度……），ACP 的 configOptions 拍平分组后的样子；category 给界面挑图标 */
export const configOption = obj({
  id: str(200),
  name: str(500),
  category: opt(str(100)),
  value: str(500),
  choices: (raw: unknown) => arr(configChoice, 500)(raw) ?? [],
});
const usage = obj({ used: num, size: num });
/** 一个对话最多排这么多句 */
export const MAX_QUEUED = 50;
/**
 * 主人排着、等这一轮结束再发的一句（product.md 第 157 条）：存在服务端、由服务端发，界面关着也照发。
 * id 是这一句的编号（拿回去改、不发、引导时用），files 是带的附件
 */
export const queuedSay = obj({
  id: str(64),
  text: str(100_000),
  files: opt(readAttachments),
});
export type QueuedSay = Out<typeof queuedSay>;
/** takeQueued 的回答：拿走的那几句 */
export const readTaken = (v: unknown): QueuedSay[] | undefined =>
  obj({ taken: arr(queuedSay, MAX_QUEUED) })(v)?.taken;
/**
 * error：status 为 error 时，词条的键；archivedAt：归档的时间（侧栏不列，「会话」页的「已归档」里列）；
 * parent：上级对话（有就是别的 agent 派出来的子对话，adr-026 §3.1）；role：派它时给的角色；job：这一路活做得怎么样；
 * step：它对应上级计划里的哪一步（任务面板把它的计划挂在那一步下面，§3.11）
 */
const sessionMeta = obj({
  id,
  projectId: id,
  agent: lit(AGENT_IDS),
  title: str(1000),
  createdAt: num,
  updatedAt: num,
  status: lit(SESSION_STATUSES),
  config: many(configOption),
  usage: opt(usage),
  error: opt(str(200)),
  archivedAt: opt(num),
  parent: opt(id),
  role: opt(str(200)),
  job: opt(lit(JOB_STATES)),
  step: opt(str(300)),
  /** 在自己的工作区里干时的目录和分支（adr-031 §4）；在项目目录里就没有 */
  cwd: opt(str()),
  branch: opt(str(500)),
  /** 外部管理者派来的活单（adr-036）：管理者的编号 */
  manager: opt(str(64)),
  /** 用到多少 token 就压缩上下文（contract/chat/compact.ts）；没有就是 agent 自己定 */
  compactAt: opt(num),
  /** 主人排着的话，按发出的先后 */
  queued: opt(arr(queuedSay, MAX_QUEUED)),
  /**
   * 排着的被按住了、服务端不会自己发：这一轮是被停下或出错收场的，或者 app 重启过。
   * 界面看到就把它们拿回输入框，发不发由主人再定
   */
  queueHeld: opt(bool),
});
/** getSession 的回答：元数据和全部事件，界面用 foldChat 叠 */
const sessionDetail = obj({ meta: sessionMeta, events: many(readChatEvent) });
/** sessions.event 推送：一批新事件，from 是第一条的序号；有一条坏的整批不认（序号会对不上，让界面整个重取） */
const eventsPush = obj({
  sessionId: id,
  from: num,
  events: arr(readChatEvent, 100_000, true),
});
/** 一条没答的主人请求（adr-017 §5） */
const ownerRequest = obj({
  id,
  sessionId: id,
  ask: readAskContent,
  createdAt: num,
});
/** 对话面板右上角的环境信息（adr-017 §8）：instructions 是项目里给 agent 的指令文件，mcpTools 是网关给了几个工具 */
const environment = obj({
  host: str(500),
  project: obj({ name: str(500), path: str() }),
  git: opt(obj({ branch: str(500), worktree: bool })),
  /** 对话在自己的工作区里干时，工作区的路径（adr-031 §4）；在项目目录里就没有 */
  cwd: opt(str()),
  /** 工作区从哪个基础分支开的 */
  base: opt(str(200)),
  instructions: many(str(200)),
  agent: obj({ id: lit(AGENT_IDS), name: str(200), version: opt(str(100)) }),
  config: many(configOption),
  mcpTools: num,
  usage: opt(usage),
});

/**
 * 选基础分支用（adr-031 §3）：repo 表示项目是不是 git 仓库；remoteDefault 是远端的默认分支，
 * base 是主人手动选的（没有就跟 remoteDefault）
 */
const projectBranches = obj({
  repo: bool,
  branches: arr(str(200), 5000),
  remoteDefault: opt(str(200)),
  base: opt(str(200)),
});
export const readProjectBranches = projectBranches;

/**
 * 对话工作区查出来的样子（adr-031 §5）：clean 能清；dirty 有没提交的改动；unmerged 有没进基础分支的提交；
 * gone 目录已经没了；failed 查不了。changes 是没提交的文件，commits 是没进基础分支的提交标题，各最多 20 条
 */
export const SPACE_STATES = [
  "clean",
  "dirty",
  "unmerged",
  "gone",
  "failed",
] as const;
export type SpaceState = (typeof SPACE_STATES)[number];
export interface SpaceReport {
  state: SpaceState;
  branch?: string;
  changes: string[];
  commits: string[];
}
/** 项目下「留着的工作区」的一条：哪个对话的（对话删了就没有）、占多少磁盘 */
const keptSpace = obj({
  dir: str(4000),
  branch: opt(str(200)),
  session: opt(id),
  title: opt(str(1000)),
  state: lit(SPACE_STATES),
  changes: arr(str(4000), 20),
  commits: arr(str(1000), 20),
  sizeKb: opt(num),
});
export const readKeptSpaces = many(keptSpace);
export type KeptSpace = Out<typeof keptSpace>;
export type ProjectBranches = Out<typeof projectBranches>;
export type Project = Out<typeof project>;
export type ProjectVar = Out<typeof projectVar>;
export type AgentInfo = Out<typeof agentInfo>;
export type ConfigOption = Out<typeof configOption>;
export type Usage = Out<typeof usage>;
export type SessionMeta = Out<typeof sessionMeta>;
export type SessionDetail = Out<typeof sessionDetail>;
export type OwnerRequest = Out<typeof ownerRequest>;
export type Environment = Out<typeof environment>;

export const readProject = project;
export const readProjects = many(project);
export const readAgents = many(agentInfo);
export const readSessionMeta = sessionMeta;
export const readSessions = many(sessionMeta);

/**
 * 清单里换上一个对话的新元数据（sessions.meta）：有就换、没有就加，再按「最近动过的在前」排好。
 * 没变的那几条还是原来的对象，订着自己那一条的面板不会跟着重画。
 */
export function upsertSession(
  list: readonly SessionMeta[],
  meta: SessionMeta,
): SessionMeta[] {
  return [...list.filter((s) => s.id !== meta.id), meta].sort(
    (a, b) => b.updatedAt - a.updatedAt,
  );
}
export const readSessionDetail = sessionDetail;
export const readSessionEventsPush = eventsPush;
export const readOwnerRequests = many(ownerRequest);
export const readEnvironment = environment;
