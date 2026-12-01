import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { stageApi } from "./api.ts";
import type { ClientMotion } from "./service.ts";

export function mountStage(router: Router, motion: ClientMotion): void {
  router.add(ROUTES.stageReportStep, stageApi(motion).reportStep);
}
