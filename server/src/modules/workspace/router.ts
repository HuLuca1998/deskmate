import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { workspaceApi } from "./api.ts";
import type { WorkspaceService } from "./service.ts";
/** 挂主人侧的授权管理路由。 */
export function mountWorkspace(
  router: Router,
  service: WorkspaceService | undefined,
): void {
  const api = workspaceApi(service);
  router.add(ROUTES.workspaceListGrants, api.listGrants);
  router.add(ROUTES.workspaceAnswerGrant, api.answerGrant);
  router.add(ROUTES.workspaceRevokeGrant, api.revokeGrant);
}
