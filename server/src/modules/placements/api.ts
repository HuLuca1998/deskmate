import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { readPlace } from "../../contract/placements.ts";
import type { Handler } from "../../http/router.ts";
import type { PlacementService } from "./service.ts";

export const placementsApi = (service: PlacementService) => ({
  /** ?place=home|island；没存过回 null */
  placementsGet: (({ query }) => {
    const place = readPlace(query.get("place"));
    if (!place) throw new ApiError(ERRORS.invalid, { field: "place" });
    return service.get(place);
  }) satisfies Handler,
  /** { place, items } */
  placementsSave: (({ body }) => {
    const r =
      typeof body === "object" && body !== null
        ? (body as Record<string, unknown>)
        : {};
    const place = readPlace(r.place);
    if (!place) throw new ApiError(ERRORS.invalid, { field: "place" });
    const saved = service.save(place, r.items);
    if (!saved) throw new ApiError(ERRORS.invalid, { field: "items" });
    return saved;
  }) satisfies Handler,
});
