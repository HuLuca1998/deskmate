import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import type { Handler } from "../../http/router.ts";
import { idOf } from "../projects/api.ts";
import { GOAL_ACTIONS, type GoalService } from "./service.ts";

/** 主对话的目标（adr-026 §3.14）：主人设、暂停、继续、认可、打回、清掉；字段的检查在 service 里 */
const body = (raw: unknown): Record<string, unknown> =>
  typeof raw === "object" && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};

export const goalsApi = (service: GoalService) => ({
  /** 这个对话的目标；没有就是 null */
  goalsGet: (({ query }) => ({
    goal: service.get(idOf(query.get("session"))) ?? null,
  })) satisfies Handler,
  /** 设目标（整个换掉）：只能设给主对话 */
  goalsSave: (({ body: raw }) => ({
    goal: service.save(body(raw)),
  })) satisfies Handler,
  /** 主人的动作：pause / resume / accept / reject（可带一句话）/ clear */
  goalsUpdate: (({ body: raw }) => {
    const b = body(raw);
    const action = GOAL_ACTIONS.find((a) => a === b.action);
    if (!action) throw new ApiError(ERRORS.invalid, { field: "action" });
    if (
      b.note !== undefined &&
      (typeof b.note !== "string" || b.note.length > 4000)
    )
      throw new ApiError(ERRORS.invalid, { field: "note" });
    return { goal: service.act(idOf(b.session), action, b.note) ?? null };
  }) satisfies Handler,
});
