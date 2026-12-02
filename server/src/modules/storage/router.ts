import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { storageApi } from "./api.ts";
import type { StorageService } from "./service.ts";

export function mountStorage(router: Router, service: StorageService): void {
  const api = storageApi(service);
  router.add(ROUTES.storageGetSummary, api.getSummary);
  router.add(ROUTES.storageClearCache, api.clearCache);
  router.add(ROUTES.storageOpenPath, api.openPath);
}
