import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { pluginsApi } from "./api.ts";
import type { PluginService } from "./service.ts";
import type { PluginState } from "./state.ts";

export function mountPlugins(
  router: Router,
  service: PluginService,
  state: PluginState,
): void {
  const api = pluginsApi(service, state);
  router.add(ROUTES.pluginsList, api.listPlugins);
  router.add(ROUTES.pluginsInspect, api.inspectPlugin);
  router.add(ROUTES.pluginsInstall, api.installPlugin);
  router.add(ROUTES.pluginsUpgrade, api.upgradePlugin);
  router.add(ROUTES.pluginsUpdate, api.updatePlugin);
  router.add(ROUTES.pluginsDelete, api.deletePlugin);
  router.add(ROUTES.pluginsGetSettings, api.getSettings);
  router.add(ROUTES.pluginsUpdateSettings, api.updateSettings);
  router.add(ROUTES.pluginsListWidgetViews, api.listWidgetViews);
}
