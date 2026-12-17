import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { branchNameOk } from "../../contract/chat/branch-name.ts";
import { AGENT_IDS } from "../../contract/chat/views.ts";
import type { Handler } from "../../http/router.ts";
import { idOf } from "../projects/api.ts";
import type { SessionService } from "./service.ts";
import { taskTree } from "./tree-view.ts";

/** 对话（adr-017 §9）：入参逐项查，坏的回 40001 带字段名 */
const body = (raw: unknown): Record<string, unknown> =>
  typeof raw === "object" && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};

const MAX_PROMPT = 100_000;

export const sessionsApi = (service: SessionService) => ({
  sessionsListAgents: (() => service.listAgents()) satisfies Handler,
  sessionsList: (() => service.list()) satisfies Handler,
  sessionsCreate: (({ body: raw }) => {
    const b = body(raw);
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
    const b = body(raw);
    const patch: {
      title?: string;
      config?: { id: string; value: string };
      archived?: boolean;
    } = {};
    if (b.title !== undefined) {
      if (typeof b.title !== "string" || b.title.length > 200)
        throw new ApiError(ERRORS.invalid, { field: "title" });
      patch.title = b.title.trim();
    }
    if (b.config !== undefined) {
      const c = body(b.config);
      if (typeof c.id !== "string" || typeof c.value !== "string")
        throw new ApiError(ERRORS.invalid, { field: "config" });
      patch.config = { id: c.id, value: c.value };
    }
    if (b.archived !== undefined) {
      if (typeof b.archived !== "boolean")
        throw new ApiError(ERRORS.invalid, { field: "archived" });
      patch.archived = b.archived;
    }
    return service.update(idOf(b.id), patch);
  }) satisfies Handler,
  /** 项目下「留着的工作区」（adr-031 §5）：归档或删掉的对话留下的、不干净的工作区 */
  sessionsListKeptSpaces: (({ query }) =>
    service.keptSpaces(idOf(query.get("projectId")))) satisfies Handler,
  /** 主人看过会丢什么之后点了删除：强删那个工作区和分支 */
  sessionsDeleteKeptSpace: (({ body: raw }) => {
    const b = body(raw);
    if (typeof b.dir !== "string" || b.dir.length === 0 || b.dir.length > 4000)
      throw new ApiError(ERRORS.invalid, { field: "dir" });
    return service.deleteKeptSpace(idOf(b.projectId), b.dir);
  }) satisfies Handler,
  sessionsDelete: (({ body: raw }) =>
    service.delete(idOf(body(raw).id))) satisfies Handler,
  sessionsSendPrompt: (({ body: raw }) => {
    const b = body(raw);
    if (
      typeof b.text !== "string" ||
      !b.text.trim() ||
      b.text.length > MAX_PROMPT
    )
      throw new ApiError(ERRORS.invalid, { field: "text" });
    return service.send(idOf(b.id), b.text);
  }) satisfies Handler,
  sessionsUndoReceipt: (async ({ body: raw }) => {
    const b = body(raw);
    if (typeof b.call !== "string" || b.call.length > 120)
      throw new ApiError(ERRORS.invalid, { field: "call" });
    if (b.action !== "undo" && b.action !== "redo")
      throw new ApiError(ERRORS.invalid, { field: "action" });
    await service.undoReceipt(idOf(b.id), b.call, b.action);
    return {};
  }) satisfies Handler,
  sessionsCancelTurn: (async ({ body: raw }) => {
    await service.cancel(idOf(body(raw).id));
    return {};
  }) satisfies Handler,
});
