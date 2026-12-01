import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { updateApi } from "./api.ts";
import type { Updater } from "./updater.ts";

export function mountUpdate(router: Router, updater: Updater): void {
  const api = updateApi(updater);
  router.add(ROUTES.updateGetState, api.getState);
  router.add(ROUTES.updateCheck, api.checkUpdate);
  router.add(ROUTES.updateApply, api.applyUpdate);
  router.add(ROUTES.updatePause, api.pauseUpdate);
  router.add(ROUTES.updateDiscard, api.discardUpdate);
}
