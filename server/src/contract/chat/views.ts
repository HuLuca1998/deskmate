import {
  type AskContent,
  type ChatEvent,
  readChatEvent,
  readChatEvents,
} from "./events.ts";

/**
 * 项目、对话、主人请求在接口和推送里长什么样（adr-017 §9），和收的一端的检查。
 * 事件本身的形状在 events.ts，叠成界面条目在 fold.ts。
 */

export interface Project {
  id: string;
  name: string;
  /** 本机文件夹的绝对路径 */
  path: string;
  addedAt: number;
}

/** 认识的 agent（adr-017 §2）；claude 先不接 */
export const AGENT_IDS = ["codex", "agy"] as const;
export type AgentId = (typeof AGENT_IDS)[number];

export interface AgentInfo {
  id: AgentId;
  name: string;
  /** 主人的登录 shell 里找得到这个命令 */
  installed: boolean;
  command: string;
}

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

export interface ConfigChoice {
  value: string;
  name: string;
  description?: string;
}

/** agent 给的一个配置项（模型、模式、思考深度……），ACP 的 configOptions 拍平分组后的样子 */
export interface ConfigOption {
  id: string;
  name: string;
  /** model / mode / thought_level / speed ……，界面按它挑图标和位置 */
  category?: string;
  value: string;
  choices: ConfigChoice[];
}

export interface Usage {
  used: number;
  size: number;
}

export interface SessionMeta {
  id: string;
  projectId: string;
  agent: AgentId;
  title: string;
  createdAt: number;
  updatedAt: number;
  status: SessionStatus;
  config: ConfigOption[];
  usage?: Usage;
  /** status 为 error 时：词条的键 */
  error?: string;
}

/** getSession 的回答：元数据和全部事件，界面用 foldChat 叠 */
export interface SessionDetail {
  meta: SessionMeta;
  events: ChatEvent[];
}

/** sessions.event 推送：某个对话新来的一批事件；from 是第一条的序号（从 0 数），对不上就整个重取 */
export interface SessionEventsPush {
  sessionId: string;
  from: number;
  events: ChatEvent[];
}

/** 一条没答的主人请求（adr-017 §5） */
export interface OwnerRequest {
  id: string;
  sessionId: string;
  ask: AskContent;
  createdAt: number;
}

/** 对话面板右上角的环境信息（adr-017 §8） */
export interface Environment {
  host: string;
  project: { name: string; path: string };
  git?: { branch: string; worktree: boolean };
  /** 项目里给 agent 的指令文件 */
  instructions: string[];
  agent: { id: AgentId; name: string; version?: string };
  config: ConfigOption[];
  /** MCP 网关给了几个工具 */
  mcpTools: number;
  usage?: Usage;
}

// ---- 收的一端逐项检查 ----

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 4096): string | undefined =>
  typeof v === "string" && v.length <= max ? v : undefined;
const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;
const oneOf = <T extends string>(
  list: readonly T[],
  v: unknown,
): T | undefined => list.find((x) => x === v);
function list<T>(raw: unknown, read: (v: unknown) => T | undefined): T[] {
  if (!Array.isArray(raw)) return [];
  const out: T[] = [];
  for (const r of raw) {
    const got = read(r);
    if (got !== undefined) out.push(got);
  }
  return out;
}

export function readProject(raw: unknown): Project | undefined {
  if (!isRec(raw)) return undefined;
  const id = str(raw.id, 100);
  const name = str(raw.name, 500);
  const path = str(raw.path);
  const addedAt = num(raw.addedAt);
  if (!id || name === undefined || !path || addedAt === undefined)
    return undefined;
  return { id, name, path, addedAt };
}
export const readProjects = (raw: unknown): Project[] => list(raw, readProject);

export function readAgentInfo(raw: unknown): AgentInfo | undefined {
  if (!isRec(raw)) return undefined;
  const id = oneOf(AGENT_IDS, raw.id);
  const name = str(raw.name, 200);
  const command = str(raw.command, 500);
  if (
    !id ||
    !name ||
    command === undefined ||
    typeof raw.installed !== "boolean"
  )
    return undefined;
  return { id, name, installed: raw.installed, command };
}
export const readAgents = (raw: unknown): AgentInfo[] =>
  list(raw, readAgentInfo);

function readChoice(raw: unknown): ConfigChoice | undefined {
  if (!isRec(raw)) return undefined;
  const value = str(raw.value, 500);
  const name = str(raw.name, 500);
  if (value === undefined || name === undefined) return undefined;
  const description = str(raw.description, 2000);
  return description === undefined
    ? { value, name }
    : { value, name, description };
}

export function readConfigOption(raw: unknown): ConfigOption | undefined {
  if (!isRec(raw)) return undefined;
  const id = str(raw.id, 200);
  const name = str(raw.name, 500);
  const value = str(raw.value, 500);
  if (!id || name === undefined || value === undefined) return undefined;
  const out: ConfigOption = {
    id,
    name,
    value,
    choices: list(raw.choices, readChoice),
  };
  const category = str(raw.category, 100);
  if (category) out.category = category;
  return out;
}

function readUsage(raw: unknown): Usage | undefined {
  if (!isRec(raw)) return undefined;
  const used = num(raw.used);
  const size = num(raw.size);
  return used === undefined || size === undefined ? undefined : { used, size };
}

export function readSessionMeta(raw: unknown): SessionMeta | undefined {
  if (!isRec(raw)) return undefined;
  const id = str(raw.id, 100);
  const projectId = str(raw.projectId, 100);
  const agent = oneOf(AGENT_IDS, raw.agent);
  const title = str(raw.title, 1000);
  const createdAt = num(raw.createdAt);
  const updatedAt = num(raw.updatedAt);
  const status = oneOf(SESSION_STATUSES, raw.status);
  if (
    !id ||
    !projectId ||
    !agent ||
    title === undefined ||
    createdAt === undefined ||
    updatedAt === undefined ||
    !status
  )
    return undefined;
  const out: SessionMeta = {
    id,
    projectId,
    agent,
    title,
    createdAt,
    updatedAt,
    status,
    config: list(raw.config, readConfigOption),
  };
  const usage = readUsage(raw.usage);
  if (usage) out.usage = usage;
  const error = str(raw.error, 200);
  if (error) out.error = error;
  return out;
}
export const readSessions = (raw: unknown): SessionMeta[] =>
  list(raw, readSessionMeta);

export function readSessionDetail(raw: unknown): SessionDetail | undefined {
  if (!isRec(raw)) return undefined;
  const meta = readSessionMeta(raw.meta);
  return meta ? { meta, events: readChatEvents(raw.events) } : undefined;
}

export function readSessionEventsPush(
  raw: unknown,
): SessionEventsPush | undefined {
  if (!isRec(raw)) return undefined;
  const sessionId = str(raw.sessionId, 100);
  const from = num(raw.from);
  if (!sessionId || from === undefined || !Array.isArray(raw.events))
    return undefined;
  // 一批里有一条坏的就整批不认：序号会对不上，让界面整个重取
  const events = raw.events.map(readChatEvent);
  if (events.some((e) => e === undefined)) return undefined;
  return { sessionId, from, events: events as ChatEvent[] };
}

export function readOwnerRequest(raw: unknown): OwnerRequest | undefined {
  if (!isRec(raw)) return undefined;
  const id = str(raw.id, 100);
  const sessionId = str(raw.sessionId, 100);
  const createdAt = num(raw.createdAt);
  // 借事件的检查读 ask：拼成一条 ask 事件
  const asEvent = readChatEvent({ t: 0, type: "ask", id, ask: raw.ask });
  if (!id || !sessionId || createdAt === undefined || asEvent?.type !== "ask")
    return undefined;
  return { id, sessionId, ask: asEvent.ask, createdAt };
}
export const readOwnerRequests = (raw: unknown): OwnerRequest[] =>
  list(raw, readOwnerRequest);

export function readEnvironment(raw: unknown): Environment | undefined {
  if (!isRec(raw) || !isRec(raw.project) || !isRec(raw.agent)) return undefined;
  const host = str(raw.host, 500);
  const pname = str(raw.project.name, 500);
  const ppath = str(raw.project.path);
  const aid = oneOf(AGENT_IDS, raw.agent.id);
  const aname = str(raw.agent.name, 200);
  const mcpTools = num(raw.mcpTools);
  if (
    host === undefined ||
    pname === undefined ||
    !ppath ||
    !aid ||
    !aname ||
    mcpTools === undefined
  )
    return undefined;
  const agent: Environment["agent"] = { id: aid, name: aname };
  const version = str(raw.agent.version, 100);
  if (version) agent.version = version;
  const out: Environment = {
    host,
    project: { name: pname, path: ppath },
    instructions: list(raw.instructions, (v) => str(v, 200)),
    agent,
    config: list(raw.config, readConfigOption),
    mcpTools,
  };
  if (isRec(raw.git)) {
    const branch = str(raw.git.branch, 500);
    if (branch !== undefined && typeof raw.git.worktree === "boolean")
      out.git = { branch, worktree: raw.git.worktree };
  }
  const usage = readUsage(raw.usage);
  if (usage) out.usage = usage;
  return out;
}
