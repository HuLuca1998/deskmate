import fs from "node:fs";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import {
  readAttachments,
  STORED_NAME,
} from "../../contract/chat/attachments.ts";
import { branchNameOk } from "../../contract/chat/branch-name.ts";
import { readCompactAt } from "../../contract/chat/compact.ts";
import { AGENT_IDS } from "../../contract/chat/views.ts";
import { rec } from "../../http/input.ts";
import type { Handler } from "../../http/router.ts";
import { idOf } from "../projects/api.ts";
import type { SessionService } from "./service.ts";
import { taskTree } from "./tree-view.ts";

const MAX_PROMPT = 100_000;

/** 取回附件时回的类型：只认几种图片和纯文本，别的一律当字节流下载，不让浏览器当网页渲染 */
const SAFE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  txt: "text/plain; charset=utf-8",
};
const mimeOf = (stored: string) =>
  SAFE_TYPES[stored.split(".").pop() ?? ""] ?? "application/octet-stream";

/** 主人的一句话（发一轮、引导共用）：有附件时文字可以空（adr-033 §4）；附件逐项查，坏一个整句不收 */
function readSaid(service: SessionService, raw: unknown) {
  const b = rec(raw);
  const files = b.files === undefined ? [] : readAttachments(b.files);
  if (!files || (Array.isArray(b.files) && files.length !== b.files.length))
    throw new ApiError(ERRORS.invalid, { field: "files" });
  if (
    typeof b.text !== "string" ||
    (!b.text.trim() && files.length === 0) ||
    b.text.length > MAX_PROMPT
  )
    throw new ApiError(ERRORS.invalid, { field: "text" });
  const id = idOf(b.id);
  for (const f of files) {
    if (f.stored) service.attachmentFile(id, f.stored);
    else if (
      !f.path ||
      !fs.statSync(f.path, { throwIfNoEntry: false })?.isDirectory()
    )
      throw new ApiError(ERRORS.invalid, { field: "files" });
  }
  return { id, text: b.text.trim(), files };
}

export const sessionsApi = (service: SessionService) => ({
  sessionsListAgents: (() => service.listAgents()) satisfies Handler,
  sessionsList: (() => service.list()) satisfies Handler,
  sessionsCreate: (({ body: raw }) => {
    const b = rec(raw);
    const agent = AGENT_IDS.find((a) => a === b.agent);
    if (!agent) throw new ApiError(ERRORS.invalid, { field: "agent" });
    // 新对话下拉里选的（adr-031 §4）：要不要工作区、从哪个分支开；不给就是默认
    if (b.worktree !== undefined && typeof b.worktree !== "boolean")
      throw new ApiError(ERRORS.invalid, { field: "worktree" });
    if (b.base !== undefined && !branchNameOk(b.base))
      throw new ApiError(ERRORS.invalid, { field: "base" });
    return service.create(idOf(b.projectId), agent, undefined, {
      ...(b.worktree === undefined ? {} : { worktree: b.worktree }),
      ...(b.base === undefined ? {} : { base: b.base }),
    });
  }) satisfies Handler,
  sessionsGet: (({ query }) =>
    service.get(idOf(query.get("id")))) satisfies Handler,
  /** 任务面板：这个对话所在的整棵树（从主对话起），每个节点带最近报的计划 */
  sessionsGetTree: (({ query }) =>
    taskTree(service, idOf(query.get("id")))) satisfies Handler,
  sessionsGetEnvironment: (({ query }) =>
    service.environment(idOf(query.get("id")))) satisfies Handler,
  sessionsUpdate: (({ body: raw }) => {
    const b = rec(raw);
    const patch: {
      title?: string;
      config?: { id: string; value: string };
      archived?: boolean;
      compactAt?: number | null;
    } = {};
    if (b.title !== undefined) {
      if (typeof b.title !== "string" || b.title.length > 200)
        throw new ApiError(ERRORS.invalid, { field: "title" });
      patch.title = b.title.trim();
    }
    if (b.config !== undefined) {
      const c = rec(b.config);
      if (typeof c.id !== "string" || typeof c.value !== "string")
        throw new ApiError(ERRORS.invalid, { field: "config" });
      patch.config = { id: c.id, value: c.value };
    }
    if (b.archived !== undefined) {
      if (typeof b.archived !== "boolean")
        throw new ApiError(ERRORS.invalid, { field: "archived" });
      patch.archived = b.archived;
    }
    if (b.compactAt !== undefined) {
      const line = b.compactAt === null ? null : readCompactAt(b.compactAt);
      if (line === undefined)
        throw new ApiError(ERRORS.invalid, { field: "compactAt" });
      patch.compactAt = line;
    }
    return service.update(idOf(b.id), patch);
  }) satisfies Handler,
  /** 项目下「留着的工作区」（adr-031 §5）：归档或删掉的对话留下的、不干净的工作区 */
  sessionsListKeptSpaces: (({ query }) =>
    service.keptSpaces(idOf(query.get("projectId")))) satisfies Handler,
  /** 主人看过会丢什么之后点了删除：强删那个工作区和分支 */
  sessionsDeleteKeptSpace: (({ body: raw }) => {
    const b = rec(raw);
    if (typeof b.dir !== "string" || b.dir.length === 0 || b.dir.length > 4000)
      throw new ApiError(ERRORS.invalid, { field: "dir" });
    return service.deleteKeptSpace(idOf(b.projectId), b.dir);
  }) satisfies Handler,
  sessionsDelete: (({ body: raw }) =>
    service.delete(idOf(rec(raw).id))) satisfies Handler,
  sessionsSendPrompt: (({ body: raw }) => {
    const said = readSaid(service, raw);
    return service.send(said.id, said.text, undefined, said.files);
  }) satisfies Handler,
  /** 引导：这句话不等这一轮跑完，当场送进去（product.md 第 156 条）；收的和 sendPrompt 一样 */
  sessionsSteerTurn: (({ body: raw }) => {
    const said = readSaid(service, raw);
    return service.steerTurn(said.id, said.text, said.files);
  }) satisfies Handler,
  /** 排一句等这一轮结束再发（product.md 第 157 条）；收的和 sendPrompt 一样，at 是插到第几个 */
  sessionsQueuePrompt: (({ body: raw }) => {
    const said = readSaid(service, raw);
    const at = rec(raw).at;
    if (at !== undefined && !(Number.isInteger(at) && (at as number) >= 0))
      throw new ApiError(ERRORS.invalid, { field: "at" });
    return service.queueSay(said.id, said.text, said.files, at as number);
  }) satisfies Handler,
  /** 把排着的拿走：给了 item 拿那一句，不给全拿；回拿走的那几句 */
  sessionsTakeQueued: (({ body: raw }) => {
    const b = rec(raw);
    if (b.item !== undefined && (typeof b.item !== "string" || !b.item))
      throw new ApiError(ERRORS.invalid, { field: "item" });
    return { taken: service.takeQueued(idOf(b.id), b.item) };
  }) satisfies Handler,
  /** 传一个附件：请求体是原始字节，名字、种类在查询串里 */
  sessionsUploadFile: (({ query, bytes, type }) => {
    const name = query.get("name")?.trim();
    if (!name || name.length > 255 || /[/\\\0]/.test(name))
      throw new ApiError(ERRORS.invalid, { field: "name" });
    const kind = (["image", "file", "text"] as const).find(
      (k) => k === query.get("kind"),
    );
    if (!kind) throw new ApiError(ERRORS.invalid, { field: "kind" });
    if (!bytes?.byteLength)
      throw new ApiError(ERRORS.invalid, { field: "body" });
    return service.upload(idOf(query.get("id")), name, kind, type, bytes);
  }) satisfies Handler,
  /** 取一个附件的字节：按内容哈希命名、不会变，浏览器可以一直缓存 */
  sessionsGetFile: (({ query }) => {
    const stored = query.get("file") ?? "";
    if (!STORED_NAME.test(stored))
      throw new ApiError(ERRORS.invalid, { field: "file" });
    const file = service.attachmentFile(idOf(query.get("id")), stored);
    return new Response(fs.readFileSync(file), {
      headers: {
        "Content-Type": mimeOf(stored),
        "Cache-Control": "private, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }) satisfies Handler,
  /** @ 引用：对话工作目录里的文件，按 q 排好 */
  sessionsListFiles: (({ query }) => {
    const q = query.get("q") ?? "";
    if (q.length > 300) throw new ApiError(ERRORS.invalid, { field: "q" });
    return service.listFiles(idOf(query.get("id")), q);
  }) satisfies Handler,
  sessionsUndoReceipt: (async ({ body: raw }) => {
    const b = rec(raw);
    if (typeof b.call !== "string" || b.call.length > 120)
      throw new ApiError(ERRORS.invalid, { field: "call" });
    if (b.action !== "undo" && b.action !== "redo")
      throw new ApiError(ERRORS.invalid, { field: "action" });
    await service.undoReceipt(idOf(b.id), b.call, b.action);
    return {};
  }) satisfies Handler,
  /** 整棵任务树停下：名下在干的下级都停，这个对话自己这一轮也停（算主人点的停止）；回停了哪几个下级 */
  sessionsStopTree: (async ({ body: raw }) => {
    const id = idOf(rec(raw).id);
    const stopped = service.stopTree(id);
    await service.cancel(id, true);
    return { stopped };
  }) satisfies Handler,
  sessionsCancelTurn: (async ({ body: raw }) => {
    await service.cancel(idOf(rec(raw).id), true);
    return {};
  }) satisfies Handler,
});
