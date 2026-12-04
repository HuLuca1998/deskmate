import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { AGENT_IDS } from "../../contract/chat/views.ts";
import type { Handler } from "../../http/router.ts";
import { idOf } from "../projects/api.ts";
import type { SessionService } from "./service.ts";

/** 对话（adr-017 §9）：入参逐项查，坏的回 40001 带字段名 */
const body = (raw: unknown): Record<string, unknown> =>
  typeof raw === "object" && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};

const MAX_PROMPT = 100_000;

export const sessionsApi = (service: SessionService) => ({
  listAgents: (() => service.listAgents()) satisfies Handler,
  listSessions: (() => service.list()) satisfies Handler,
  createSession: (({ body: raw }) => {
    const b = body(raw);
    const agent = AGENT_IDS.find((a) => a === b.agent);
    if (!agent) throw new ApiError(ERRORS.invalid, { field: "agent" });
    return service.create(idOf(b.projectId), agent);
  }) satisfies Handler,
  getSession: (({ query }) =>
    service.get(idOf(query.get("id")))) satisfies Handler,
  getEnvironment: (({ query }) =>
    service.environment(idOf(query.get("id")))) satisfies Handler,
  updateSession: (({ body: raw }) => {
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
  deleteSession: (({ body: raw }) =>
    service.delete(idOf(body(raw).id))) satisfies Handler,
  sendPrompt: (({ body: raw }) => {
    const b = body(raw);
    if (
      typeof b.text !== "string" ||
      !b.text.trim() ||
      b.text.length > MAX_PROMPT
    )
      throw new ApiError(ERRORS.invalid, { field: "text" });
    return service.send(idOf(b.id), b.text);
  }) satisfies Handler,
  cancelTurn: (async ({ body: raw }) => {
    await service.cancel(idOf(body(raw).id));
    return {};
  }) satisfies Handler,
});
