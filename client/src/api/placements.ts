import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import { type Place, type Placement, placementsFrom, readPlacements } from "../../../server/src/contract/placements.ts";
import { request } from "../lib/http.ts";

export async function getPlacements(place: Place): Promise<Placement[] | null> {
  return placementsFrom(await request(ROUTES.placementsGet, { query: { place } }), place);
}

export async function savePlacements(place: Place, items: readonly Placement[]): Promise<Placement[]> {
  return readPlacements(await request(ROUTES.placementsSave, { body: { place, items } }), place) ?? [];
}
