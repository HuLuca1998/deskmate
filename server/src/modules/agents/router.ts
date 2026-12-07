import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { agentsApi } from "./api.ts";
import type { AgentSettingsService } from "./service.ts";

export function mountAgents(
  router: Router,
  service: AgentSettingsService,
): void {
  const api = agentsApi(service);
  router.add(ROUTES.agentsListSettings, api.listSettings);
  router.add(ROUTES.agentsRefreshCatalog, api.refreshCatalog);
  router.add(ROUTES.agentsUpdateDefault, api.setDefault);
}
