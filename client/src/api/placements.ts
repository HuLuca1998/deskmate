import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import { type Place, type Placement, readPlacements } from "../../../server/src/contract/placements.ts";
import { request } from "../lib/http.ts";

/** 某一处的摆法；没存过是 null（界面用自己的默认摆法） */
export async function getPlacements(place: Place): Promise<Placement[] | null> {
  const raw = await request(ROUTES.placementsGet, { query: { place } });
  return raw === null ? null : (readPlacements(raw, place) ?? null);
}

export async function savePlacements(place: Place, items: readonly Placement[]): Promise<Placement[]> {
  return readPlacements(await request(ROUTES.placementsSave, { body: { place, items } }), place) ?? [];
}
