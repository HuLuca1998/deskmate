import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import { type PermissionId, type PermissionInfo, readPermissions } from "../../../server/src/contract/permissions.ts";
import { request } from "../lib/http.ts";

/** 系统权限的接口（contract/permissions.ts）：回的都是整份列表，过一遍 readPermissions */
export async function listPermissions(): Promise<PermissionInfo[]> {
  return readPermissions(await request(ROUTES.permissionsList));
}

/** 去授权：还没问过的弹系统询问，问过的打开系统设置那一页 */
export async function requestPermission(id: PermissionId): Promise<PermissionInfo[]> {
  return readPermissions(await request(ROUTES.permissionsRequest, { body: { id } }));
}

export async function openPermissionSettings(id: PermissionId): Promise<void> {
  await request(ROUTES.permissionsOpenSettings, { body: { id } });
}
