import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { codexApi } from "./api.ts";
import type { CodexService } from "./service.ts";

export function mountCodex(router: Router, service: CodexService): void {
  const api = codexApi(service);
  router.add(ROUTES.codexGet, api.getCodex);
  router.add(ROUTES.codexUpdateConfig, api.updateConfig);
  router.add(ROUTES.codexUpdateApiKey, api.updateApiKey);
}
