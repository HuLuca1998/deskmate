import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { pinsApi } from "./api.ts";
import type { PinService } from "./service.ts";

export function mountPins(router: Router, service: PinService): void {
  const api = pinsApi(service);
  router.add(ROUTES.pinsList, api.listPins);
  router.add(ROUTES.pinsPin, api.pinPanel);
  router.add(ROUTES.pinsUnpin, api.unpinPanel);
}
