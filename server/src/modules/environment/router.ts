import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { environmentApi } from "./api.ts";
import type { EnvironmentService } from "./service.ts";

export function mountEnvironment(
  router: Router,
  service: EnvironmentService,
): void {
  const api = environmentApi(service);
  router.add(ROUTES.environmentGet, api.getEnvironment);
  router.add(ROUTES.environmentCheck, api.checkEnvironment);
  router.add(ROUTES.environmentUpdateChoice, api.updateChoice);
  router.add(ROUTES.environmentPlanJobs, api.planJobs);
  router.add(ROUTES.environmentRunJobs, api.runJobs);
  router.add(ROUTES.environmentCancelJob, api.cancelJob);
  router.add(ROUTES.environmentOpenTerminal, api.openTerminal);
  router.add(ROUTES.environmentDeleteTool, api.deleteTool);
}
