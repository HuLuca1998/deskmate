import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { dockApi } from "./api.ts";
import type { DockService } from "./service.ts";

export function mountDock(router: Router, service: DockService): void {
  const api = dockApi(service);
  router.add(ROUTES.dockGet, api.getLayout);
  router.add(ROUTES.dockSave, api.saveLayout);
}
