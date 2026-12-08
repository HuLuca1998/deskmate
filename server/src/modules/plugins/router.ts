import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { pluginsApi } from "./api.ts";
import type { DesktopCards } from "./desktop.ts";
import type { PluginService } from "./service.ts";
import type { PluginState } from "./state.ts";

export function mountPlugins(
  router: Router,
  service: PluginService,
  state: PluginState,
  desktop: DesktopCards,
): void {
  const api = pluginsApi(service, state, desktop);
  router.add(ROUTES.pluginsRestart, api.restartPlugin);
  router.add(ROUTES.pluginsList, api.listPlugins);
  router.add(ROUTES.pluginsListUpdates, api.listUpdates);
  router.add(ROUTES.pluginsInspect, api.inspectPlugin);
  router.add(ROUTES.pluginsInstall, api.installPlugin);
  router.add(ROUTES.pluginsUpgrade, api.upgradePlugin);
  router.add(ROUTES.pluginsUpdate, api.updatePlugin);
  router.add(ROUTES.pluginsDelete, api.deletePlugin);
  router.add(ROUTES.pluginsGetSettings, api.getSettings);
  router.add(ROUTES.pluginsUpdateSettings, api.updateSettings);
  router.add(ROUTES.pluginsListWidgetViews, api.listWidgetViews);
  router.add(ROUTES.pluginsListDesktop, api.listDesktopCards);
  router.add(ROUTES.pluginsOpenDesktop, api.openDesktopCard);
  router.add(ROUTES.pluginsCloseDesktop, api.closeDesktopCard);
  router.add(ROUTES.pluginsResizeDesktop, api.resizeDesktopCard);
}
