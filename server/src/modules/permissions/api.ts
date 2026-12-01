import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { readPermissionId } from "../../contract/permissions.ts";
import type { Handler } from "../../http/router.ts";
import type { PermissionService } from "./service.ts";

const idOf = (body: unknown) => {
  const id = readPermissionId(
    typeof body === "object" && body !== null
      ? (body as Record<string, unknown>).id
      : undefined,
  );
  if (!id) throw new ApiError(ERRORS.invalid, { field: "id" });
  return id;
};

export const permissionsApi = (service: PermissionService) => ({
  listPermissions: (() => service.refresh()) satisfies Handler,
  requestPermission: (({ body }) =>
    service.request(idOf(body))) satisfies Handler,
  openSettings: (({ body }) => {
    service.openSettings(idOf(body));
    return null;
  }) satisfies Handler,
  requirePermission: (({ body }) =>
    service.require(idOf(body))) satisfies Handler,
});
