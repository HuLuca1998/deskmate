import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { rec } from "../../http/input.ts";
import type { Handler } from "../../http/router.ts";
import { idOf } from "../projects/api.ts";
import { GOAL_ACTIONS, type GoalService } from "./service.ts";

export const goalsApi = (service: GoalService) => ({
  /** 这个对话的目标；没有就是 null */
  goalsGet: (({ query }) => ({
    goal: service.get(idOf(query.get("session"))) ?? null,
  })) satisfies Handler,
  /** 设目标（整个换掉）：只能设给主对话 */
  goalsSave: (({ body: raw }) => ({
    goal: service.save(rec(raw)),
  })) satisfies Handler,
  /** 主人的动作：pause / resume / accept / reject（可带一句话）/ clear */
  goalsUpdate: (({ body: raw }) => {
    const b = rec(raw);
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
