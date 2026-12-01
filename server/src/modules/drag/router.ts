import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { dragApi } from "./api.ts";
import type { DragService } from "./service.ts";

export function mountDrag(router: Router, service: DragService): void {
  const api = dragApi(service);
  router.add(ROUTES.dragReport, api.reportDrag);
  router.add(ROUTES.dragReportScale, api.reportScale);
}
