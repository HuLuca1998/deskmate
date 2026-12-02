import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { systemMonitorApi } from "./api.ts";
import type { SystemMonitorService } from "./service.ts";

export function mountSystemMonitor(
  router: Router,
  service: SystemMonitorService,
): void {
  const api = systemMonitorApi(service);
  router.add(ROUTES.systemGetSnapshot, api.getSnapshot);
}
