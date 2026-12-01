import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import { request } from "../lib/http.ts";

/** dockview 版面的接口：取回来的由 dock.tsx 用 readSavedDock 再查 */
export function getLayout(): Promise<unknown> {
  return request(ROUTES.dockGet);
}

export async function saveLayout(layout: unknown): Promise<void> {
  await request(ROUTES.dockSave, { body: layout });
}
