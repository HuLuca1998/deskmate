import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { type MountEndpoints, mcpApi } from "./api.ts";
import type { McpService } from "./service.ts";

export function mountMcp(
  router: Router,
  service: McpService,
  endpoints: MountEndpoints,
): void {
  const api = mcpApi(service, endpoints);
  router.add(ROUTES.mcpList, api.listServers);
  router.add(ROUTES.mcpAdd, api.addServers);
  router.add(ROUTES.mcpUpdateServer, api.updateServer);
  router.add(ROUTES.mcpUpdateTool, api.updateTool);
  router.add(ROUTES.mcpUpdateSecret, api.updateSecret);
  router.add(ROUTES.mcpRestart, api.restartServer);
  router.add(ROUTES.mcpDelete, api.deleteServer);
  router.add(ROUTES.mcpCreateMount, api.createMount);
  router.add(ROUTES.mcpDeleteMount, api.deleteMount);
}
