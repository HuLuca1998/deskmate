import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { diagApi } from "./api.ts";
import type { DiagService } from "./service.ts";

export function mountDiag(router: Router, service: DiagService): void {
  router.add(ROUTES.diagReportFrames, diagApi(service).reportFrames);
}
