import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { islandApi } from "./api.ts";
import type { IslandService } from "./service.ts";

export function mountIsland(router: Router, service: IslandService): void {
  const api = islandApi(service);
  router.add(ROUTES.islandGetLayout, api.getLayout);
  router.add(ROUTES.islandReportHover, api.reportHover);
  router.add(ROUTES.islandOpenClient, api.openClient);
  router.add(ROUTES.islandToggleClient, api.toggleClient);
  router.add(ROUTES.islandCloseClient, api.closeClient);
}
