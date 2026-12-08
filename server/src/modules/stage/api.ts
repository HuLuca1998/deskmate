import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { readStageStep } from "../../contract/stage.ts";
import type { Handler } from "../../http/router.ts";
import type { ClientMotion } from "./service.ts";

export const stageApi = (motion: ClientMotion) => ({
  /** { step }：舞台页面走完了哪一步 */
  stageReportStep: (({ body }) => {
    const raw =
      typeof body === "object" && body !== null
        ? (body as Record<string, unknown>).step
        : undefined;
    const step = readStageStep(raw);
    if (!step) throw new ApiError(ERRORS.invalid, { field: "step" });
    motion.step(step);
    return null;
  }) satisfies Handler,
});
