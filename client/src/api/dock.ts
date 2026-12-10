import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import { readWorkbenchState, type WorkbenchState } from "../../../server/src/contract/workbench.ts";
import { request } from "../lib/http.ts";

/** dockview 版面的接口：取回来的由 dock.tsx 用 readSavedDock 再查 */
export function getLayout(): Promise<unknown> {
  return request(ROUTES.dockGet);
}

export async function saveLayout(layout: unknown): Promise<void> {
  await request(ROUTES.dockSave, { body: layout });
}

/** 一个对话自己的工作台版面（adr-023）：取回来的当 unknown 查过再用 */
export async function getWorkbench(session: string): Promise<WorkbenchState> {
  return readWorkbenchState(await request(ROUTES.dockGetWorkbench, { query: { session } }));
}

export async function saveWorkbench(session: string, state: WorkbenchState): Promise<void> {
  await request(ROUTES.dockSaveWorkbench, { body: { session, state } });
}
