import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { settingsApi } from "./api.ts";
import type { SettingsService } from "./service.ts";

export function mountSettings(router: Router, service: SettingsService): void {
  const api = settingsApi(service);
  router.add(ROUTES.settingsGet, api.getSettings);
  router.add(ROUTES.settingsUpdate, api.updateSettings);
}
