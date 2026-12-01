import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { permissionsApi } from "./api.ts";
import type { PermissionService } from "./service.ts";

export function mountPermissions(
  router: Router,
  service: PermissionService,
): void {
  const api = permissionsApi(service);
  router.add(ROUTES.permissionsList, api.listPermissions);
  router.add(ROUTES.permissionsRequest, api.requestPermission);
  router.add(ROUTES.permissionsOpenSettings, api.openSettings);
  router.add(ROUTES.permissionsRequire, api.requirePermission);
}
