import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { uiApi } from "./api.ts";
import type { UiService } from "./service.ts";

export function mountUi(router: Router, service: UiService): void {
  const api = uiApi(service);
  router.add(ROUTES.uiOpenSettings, api.openSettings);
  router.add(ROUTES.uiGetEditing, api.getEditing);
  router.add(ROUTES.uiSetEditing, api.setEditing);
}
