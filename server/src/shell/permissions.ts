import { shell, systemPreferences } from "electron";
import type {
  PermissionId,
  PermissionStatus,
} from "../contract/permissions.ts";
import type { PermissionSystem } from "../modules/permissions/service.ts";

/** 系统设置里各个权限那一页（x-apple.systempreferences 链接，macOS 13 起照旧能用） */
const PANES: Record<PermissionId, string> = {
  accessibility:
    "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
  screen:
    "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
  microphone:
    "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
  notifications: "x-apple.systempreferences:com.apple.preference.notifications",
};

const media = (raw: string): PermissionStatus => {
  if (raw === "granted" || raw === "denied" || raw === "restricted") return raw;
  if (raw === "not-determined") return "notDetermined";
  return "unknown";
};

/**
 * 问 macOS：用 Electron 的 systemPreferences，不另写原生代码（docs/rules/05-electron.md §5）。
 * 通知的开关系统不告诉 app，只能是 unknown。不是 macOS 的话一律 unknown。
 * 注意：开发态跑的是 node_modules 里的 Electron.app，系统设置里看到的名字是 Electron，不是 Deskmate。
 */
export const macPermissions: PermissionSystem = {
  status(id) {
    if (process.platform !== "darwin") return "unknown";
    if (id === "accessibility")
      return systemPreferences.isTrustedAccessibilityClient(false)
        ? "granted"
        : "denied";
    if (id === "screen")
      return media(systemPreferences.getMediaAccessStatus("screen"));
    if (id === "microphone")
      return media(systemPreferences.getMediaAccessStatus("microphone"));
    return "unknown";
  },
  async ask(id) {
    if (process.platform !== "darwin") return;
    // 辅助功能：传 true 会弹系统那个「要在系统设置里允许」的框
    if (id === "accessibility")
      systemPreferences.isTrustedAccessibilityClient(true);
    if (id === "microphone")
      await systemPreferences
        .askForMediaAccess("microphone")
        .catch(() => false);
  },
  openSettings(id) {
    void shell.openExternal(PANES[id]).catch(() => {});
  },
};
