import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { readPermissionId } from "../../contract/permissions.ts";
import { rec } from "../../http/input.ts";
import type { Handler } from "../../http/router.ts";
import type { PermissionService } from "./service.ts";

const idOf = (body: unknown) => {
  const id = readPermissionId(rec(body).id);
  if (!id) throw new ApiError(ERRORS.invalid, { field: "id" });
  return id;
};

export const permissionsApi = (service: PermissionService) => ({
  permissionsList: (() => service.list()) satisfies Handler,
  permissionsRequest: (({ body }) =>
    service.request(idOf(body))) satisfies Handler,
  permissionsOpenSettings: (({ body }) => {
    service.openSettings(idOf(body));
    return null;
  }) satisfies Handler,
  permissionsRequire: (({ body }) =>
    service.require(idOf(body))) satisfies Handler,
});
