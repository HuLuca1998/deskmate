import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { readFrameStats } from "../../contract/checks.ts";
import type { Handler } from "../../http/router.ts";
import type { DiagService } from "./service.ts";

export const diagApi = (service: DiagService) => ({
  diagReportFrames: (({ body }) => {
    const stats = readFrameStats(body);
    if (!stats) throw new ApiError(ERRORS.invalid, { field: "stats" });
    service.reportFrames(stats);
    return null;
  }) satisfies Handler,
});
