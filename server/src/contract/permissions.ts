/**
 * macOS 的系统权限（product.md 第 62 条）：哪几样、现在开没开、收的一端怎么查。
 * 状态由主进程问系统（modules/permissions/system.ts），界面只看、只请求。
 */

/** 辅助功能、屏幕录制、麦克风、通知 */
export type PermissionId =
  | "accessibility"
  | "screen"
  | "microphone"
  | "notifications";
export const PERMISSION_IDS: readonly PermissionId[] = [
  "accessibility",
  "screen",
  "microphone",
  "notifications",
];

/**
 * granted 已允许；denied 没允许（或被关掉了）；notDetermined 还没问过；restricted 被管理策略禁了；
 * unknown 系统不告诉 app（通知就是这样），只能去系统设置看
 */
export type PermissionStatus =
  | "granted"
  | "denied"
  | "notDetermined"
  | "restricted"
  | "unknown";
const STATUSES: readonly PermissionStatus[] = [
  "granted",
  "denied",
  "notDetermined",
  "restricted",
  "unknown",
];

export interface PermissionInfo {
  id: PermissionId;
  status: PermissionStatus;
}

export function readPermissionId(raw: unknown): PermissionId | undefined {
  return PERMISSION_IDS.find((id) => id === raw);
}

/** 权限列表（接口回复、permissions.changed）：认不出的项丢掉，按固定顺序排、每样一项 */
export function readPermissions(raw: unknown): PermissionInfo[] {
  const list =
    typeof raw === "object" && raw !== null
      ? (raw as Record<string, unknown>).items
      : undefined;
  if (!Array.isArray(list)) return [];
  const out: PermissionInfo[] = [];
  for (const id of PERMISSION_IDS) {
    const entry = list.find(
      (e) =>
        typeof e === "object" &&
        e !== null &&
        (e as Record<string, unknown>).id === id,
    );
    const status = STATUSES.find(
      (s) => s === (entry as Record<string, unknown> | undefined)?.status,
    );
    if (status) out.push({ id, status });
  }
  return out;
}
