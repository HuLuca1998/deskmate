import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { appApi } from "./api.ts";
import type { AppService } from "./service.ts";

export function mountApp(router: Router, service: AppService): void {
  const api = appApi(service);
  router.add(ROUTES.appGetInfo, api.getInfo);
}
