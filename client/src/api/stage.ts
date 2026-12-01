import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import type { StageStep } from "../../../server/src/contract/stage.ts";
import { request } from "../lib/http.ts";

/** 舞台页面走完一步，报给主进程（contract/stage.ts） */
export function reportStep(step: StageStep): void {
  void request(ROUTES.stageReportStep, { body: { step } }).catch(() => {
    // 报丢了也不要紧：主进程的看门狗到时间会自己收场
  });
}
