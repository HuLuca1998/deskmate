import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import type { PermissionId, PermissionInfo } from "../../../server/src/contract/permissions.ts";
import { listPermissions, openPermissionSettings, requestPermission } from "../api/permissions.ts";
import { qk } from "../lib/query-keys.ts";
import { useAction } from "./use-action.ts";

/**
 * 系统权限（product.md 第 62 条）：现在的状态、去授权、打开系统设置。
 * 主人在系统设置里改了开关，回到 Deskmate 时主进程会再查并推 permissions.changed（useEvents 写进缓存）。
 */
export function usePermissions(): {
  items: readonly PermissionInfo[];
  request(id: PermissionId): void;
  openSettings(id: PermissionId): void;
} {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: qk.permissions,
    queryFn: listPermissions,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const ask = useAction(requestPermission);
  const open = useAction(openPermissionSettings);
  const request = useCallback(
    (id: PermissionId) =>
      void ask.run(id).then((items) => {
        if (items) queryClient.setQueryData(qk.permissions, items);
      }),
    [ask, queryClient],
  );
  return { items: data ?? [], request, openSettings: (id) => void open.run(id) };
}
