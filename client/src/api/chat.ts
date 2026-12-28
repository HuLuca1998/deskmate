import { ERRORS } from "../../../server/src/contract/api/errors.ts";
import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import {
  type Attachment,
  type FileHit,
  readAttachment,
  readFileHits,
} from "../../../server/src/contract/chat/attachments.ts";
import type { AskAnswer } from "../../../server/src/contract/chat/events.ts";
import { type FolderListing, readFolderListing } from "../../../server/src/contract/chat/folders.ts";
import {
  type AgentId,
  type AgentInfo,
  type Environment,
  type OwnerRequest,
  type Project,
  type QueuedSay,
  readAgents,
  readEnvironment,
  readOwnerRequests,
  readProject,
  readProjects,
  readSessionDetail,
  readSessionMeta,
  readSessions,
  readTaken,
  type SessionDetail,
  type SessionMeta,
} from "../../../server/src/contract/chat/views.ts";
import { ApiError, request, requestBytes } from "../lib/http.ts";

/**
 * 项目、对话、主人请求的接口（docs/adr-017-对话与项目.md §9）：回的都过一遍 contract 的 read*（硬规矩 4）。
 */

const bad = () => new ApiError(ERRORS.internal.code, ERRORS.internal.key);
function must<T>(v: T | undefined): T {
  if (v === undefined) throw bad();
  return v;
}

// ---- 项目 ----

export async function listProjects(): Promise<Project[]> {
  return readProjects(await request(ROUTES.projectsList));
}

/** 不给 path 就弹系统的选文件夹框；主人取消了 project 是 null */
export async function addProject(path?: string): Promise<{ project: Project | null; projects: Project[] }> {
  const raw = (await request(ROUTES.projectsAdd, { body: path === undefined ? {} : { path } })) as {
    project?: unknown;
    projects?: unknown;
  } | null;
  return {
    project: raw?.project ? must(readProject(raw.project)) : null,
    projects: readProjects(raw?.projects),
  };
}

/** 网页里选文件夹：列这台电脑上 path 下面的文件夹（不给就是个人目录）；读不懂回 null */
export async function listFolders(path?: string): Promise<FolderListing | null> {
  return readFolderListing(await request(ROUTES.projectsListFolders, path ? { query: { path } } : {})) ?? null;
}

/** 项目里的一个相对路径是文件、文件夹还是不存在；读不懂当文件（交给预览，由它报错） */
export async function pathKind(project: string, path: string): Promise<"file" | "dir" | "missing"> {
  const res = await request(ROUTES.projectsGetPathKind, { query: { id: project, path } });
  const kind = typeof res === "object" && res !== null ? (res as { kind?: unknown }).kind : undefined;
  return kind === "dir" || kind === "missing" ? kind : "file";
}

/** 只从清单拿掉，不碰文件夹；它的对话一起删 */
export async function deleteProject(id: string): Promise<Project[]> {
  return readProjects(await request(ROUTES.projectsDelete, { body: { id } }));
}

/** 在访达中显示 */
export async function openProject(id: string): Promise<void> {
  await request(ROUTES.projectsOpen, { body: { id } });
}

// ---- 对话 ----

export async function listAgents(): Promise<AgentInfo[]> {
  return readAgents(await request(ROUTES.sessionsListAgents));
}

export async function listSessions(): Promise<SessionMeta[]> {
  return readSessions(await request(ROUTES.sessionsList));
}

/**
 * 新建对话要等服务端拉一下远端的基础分支（限 15 秒）再开 git 工作区：默认的 15 秒不够，
 * 界面先报「没在规定时间里回话」，过一会儿对话自己冒出来
 */
const CREATE_MS = 60_000;
/**
 * 归档要等下级收尾（请它补评分，每次最多 120 秒、最多两次）、再拉一次远端查工作区能不能清；
 * 取消归档要重开工作区。到点前回不来的才算超时
 */
const ARCHIVE_MS = 300_000;

export async function createSession(projectId: string, agent: AgentId): Promise<SessionMeta> {
  return must(
    readSessionMeta(await request(ROUTES.sessionsCreate, { body: { projectId, agent }, timeoutMs: CREATE_MS })),
  );
}

export async function getSession(id: string): Promise<SessionDetail> {
  return must(readSessionDetail(await request(ROUTES.sessionsGet, { query: { id } })));
}

export async function getEnvironment(id: string): Promise<Environment> {
  return must(readEnvironment(await request(ROUTES.sessionsGetEnvironment, { query: { id } })));
}

/** 改标题、改压缩线（null 回到自动）、改一个配置项（模型、模式、思考深度……，值要是这个配置项给的选项之一），或者归档 / 取消归档 */
export async function updateSession(
  id: string,
  patch: { title?: string; config?: { id: string; value: string }; archived?: boolean; compactAt?: number | null },
): Promise<SessionMeta> {
  // 只有归档、取消归档慢；改标题、改配置照旧按默认的时间算
  const slow = patch.archived === undefined ? {} : { timeoutMs: ARCHIVE_MS };
  return must(readSessionMeta(await request(ROUTES.sessionsUpdate, { body: { id, ...patch }, ...slow })));
}

export async function deleteSession(id: string): Promise<SessionMeta[]> {
  return readSessions(await request(ROUTES.sessionsDelete, { body: { id } }));
}

/** 发一句话：立刻回，这一轮的进展全靠推送 sessions.event；files 是带的附件（adr-033） */
export async function sendPrompt(id: string, text: string, files: readonly Attachment[] = []): Promise<SessionMeta> {
  const body = files.length ? { id, text, files } : { id, text };
  return must(readSessionMeta(await request(ROUTES.sessionsSendPrompt, { body })));
}

/**
 * 引导（product.md 第 156 条）：这句话不等这一轮跑完，当场送进正在跑的这一轮。
 * 这一轮现在收不了抛 err.chat.steerFailed（话没丢，调用方留在队里）；没有一轮在跑时服务按正常的一轮发
 */
export async function steerTurn(id: string, text: string, files: readonly Attachment[] = []): Promise<SessionMeta> {
  const body = files.length ? { id, text, files } : { id, text };
  return must(readSessionMeta(await request(ROUTES.sessionsSteerTurn, { body })));
}

/**
 * 排一句（product.md 第 157 条）：存在服务端，这一轮正常结束、对话空下来时服务端自己发，界面关着也照发。
 * 对话本来就空着时服务直接当一轮发。at 是插到第几个（引导没送成放回原处）；回的元数据里带着现在排着的
 */
export async function queuePrompt(
  id: string,
  text: string,
  files: readonly Attachment[] = [],
  at?: number,
): Promise<SessionMeta> {
  const body = { id, text, ...(files.length ? { files } : {}), ...(at === undefined ? {} : { at }) };
  return must(readSessionMeta(await request(ROUTES.sessionsQueuePrompt, { body })));
}

/** 把排着的拿走（拿回输入框改、不发了、要引导）：给了 item 拿那一句，不给全拿；回拿走的那几句 */
export async function takeQueued(id: string, item?: string): Promise<QueuedSay[]> {
  const body = item === undefined ? { id } : { id, item };
  return must(readTaken(await request(ROUTES.sessionsTakeQueued, { body })));
}

// ---- 附件（adr-033） ----

/** 传一个附件：回服务存好的样子 */
export async function uploadFile(
  id: string,
  file: Blob,
  name: string,
  kind: "image" | "file" | "text",
  signal?: AbortSignal,
): Promise<Attachment> {
  const got = await request(ROUTES.sessionsUploadFile, {
    raw: file,
    query: { id, name, kind },
    ...(signal ? { signal } : {}),
  });
  return must(readAttachment(got));
}

/** 取一个附件的字节 */
export function getFile(id: string, stored: string): Promise<Blob> {
  return requestBytes(ROUTES.sessionsGetFile, { id, file: stored });
}

/** @ 引用：对话工作目录里的文件 */
export async function listFiles(id: string, q: string, signal?: AbortSignal): Promise<FileHit[]> {
  return readFileHits(await request(ROUTES.sessionsListFiles, { query: { id, q }, ...(signal ? { signal } : {}) }));
}

/** 客户端里弹系统的选文件夹框；取消或网页里回 null */
export async function pickFolder(): Promise<string | null> {
  const got = await request(ROUTES.projectsPickFolder, { body: {} });
  const path = (got as { path?: unknown } | null)?.path;
  return typeof path === "string" && path.startsWith("/") ? path : null;
}

export async function cancelTurn(id: string): Promise<void> {
  await request(ROUTES.sessionsCancelTurn, { body: { id } });
}

/**
 * 撤回 / 恢复一张回执（adr-027 §9.4、adr-028）：call 是 ToolItem.call.id（网关那次调用的编号）。
 * 成了对话会推一条 receipt 事件，ToolItem.receipt 跟着变；插件做不成抛 err.chat.receiptFailed（params.detail 是原因）。
 */
export async function undoReceipt(id: string, call: string, action: "undo" | "redo"): Promise<void> {
  await request(ROUTES.sessionsUndoReceipt, { body: { id, call, action } });
}

// ---- 找主人 ----

export async function answerOwnerRequest(id: string, answer: AskAnswer): Promise<OwnerRequest[]> {
  return readOwnerRequests(await request(ROUTES.ownerAnswerRequest, { body: { id, answer } }));
}
