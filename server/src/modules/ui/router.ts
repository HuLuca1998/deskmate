import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { uiApi } from "./api.ts";
import type { UiService } from "./service.ts";

export function mountUi(router: Router, service: UiService): void {
  router.add(ROUTES.uiOpenSettings, uiApi(service).openSettings);
}
