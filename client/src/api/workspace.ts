import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import { request } from "../lib/http.ts";

/** 授权列表与待答卡片；调用方将 unknown 逐项检查后再使用。 */
export const listGrants = (): Promise<unknown> => request(ROUTES.workspaceListGrants);
/** 主人在宿主授权卡上的答复。 */
export const answerGrant = (requestId: string, allow: boolean): Promise<unknown> =>
  request(ROUTES.workspaceAnswerGrant, { body: { requestId, allow } });
/** 撤销插件某个项目或全部项目的授权。 */
export const revokeGrant = (plugin: string, project?: string): Promise<unknown> =>
  request(ROUTES.workspaceRevokeGrant, { body: { plugin, project } });
