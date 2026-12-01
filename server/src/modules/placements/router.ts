import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { placementsApi } from "./api.ts";
import type { PlacementService } from "./service.ts";

export function mountPlacements(
  router: Router,
  service: PlacementService,
): void {
  const api = placementsApi(service);
  router.add(ROUTES.placementsGet, api.getPlacements);
  router.add(ROUTES.placementsSave, api.savePlacements);
}
