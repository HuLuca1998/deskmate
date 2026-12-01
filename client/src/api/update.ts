import { ERRORS } from "../../../server/src/contract/api/errors.ts";
import { ROUTES, type RouteDef } from "../../../server/src/contract/api/routes.ts";
import { readUpdateState, type UpdateState } from "../../../server/src/contract/update-state.ts";
import { ApiError, request } from "../lib/http.ts";

/** 更新模块的接口：每个都回最新的整份状态 */
async function call(route: RouteDef): Promise<UpdateState> {
  const state = readUpdateState(await request(route));
  if (!state) throw new ApiError(ERRORS.offline.code, ERRORS.offline.key);
  return state;
}

export const getUpdateState = () => call(ROUTES.updateGetState);
export const checkUpdate = () => call(ROUTES.updateCheck);
export const applyUpdate = () => call(ROUTES.updateApply);
export const pauseUpdate = () => call(ROUTES.updatePause);
export const discardUpdate = () => call(ROUTES.updateDiscard);
