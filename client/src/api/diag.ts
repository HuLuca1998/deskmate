import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import type { FrameStats } from "../../../server/src/contract/checks.ts";
import { request } from "../lib/http.ts";

/** 自查：量完的帧耗时交给 server 打成 FRAMES 一行。失败了不打扰人 */
export function reportFrames(stats: FrameStats): void {
  request(ROUTES.diagReportFrames, { body: stats }).catch(() => {
    // 量帧只是自查用的记录，没交上去不影响任何东西
  });
}
