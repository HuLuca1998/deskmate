import { app, powerSaveBlocker } from "electron";
import type { Settings } from "../contract/settings.ts";
import { menuLabels } from "../i18n/app-menu.ts";
import { installAppMenu } from "./app-menu.ts";
import { shouldShowDock } from "./dock-visibility.ts";
import {
  createDockIconSync,
  installMenubar,
  removeMenubar,
} from "./menubar.ts";

export interface SystemShellDeps {
  packaged: boolean;
  selfCheck: boolean;
  tooltip: string;
  islandAllowed: boolean;
  getSettings(): Settings;
  toggleIsland(): void;
  isIslandVisible(): boolean;
  openClient(): void;
  openSettings(): void;
  isClientOpen(): boolean;
}

/**
 * macOS 系统外壳同步：开机启动、防休眠（powerSaveBlocker）、应用菜单、系统菜单栏图标与程序坞 Dock 显隐。
 * 统一收拢在这里，保持 server/src/index.ts 清晰且不超单文件行数上限。
 */
export function createSystemShell(deps: SystemShellDeps) {
  const syncDockIcon = createDockIconSync(deps.packaged);
  let powerBlockerId: number | undefined;
  let menuKey = "";

  const syncDock = (): void => {
    syncDockIcon(
      shouldShowDock({
        clientOpen: deps.isClientOpen(),
        islandVisible: deps.isIslandVisible(),
        menubarVisible:
          !deps.selfCheck && !deps.getSettings().general.hideMenubarIcon,
        selfCheck: deps.selfCheck,
      }),
    );
  };

  const syncGeneral = (): void => {
    if (deps.selfCheck) return;
    const g = deps.getSettings().general;
    if (g.keepAwake) {
      if (
        powerBlockerId === undefined ||
        !powerSaveBlocker.isStarted(powerBlockerId)
      ) {
        powerBlockerId = powerSaveBlocker.start("prevent-app-suspension");
      }
    } else if (powerBlockerId !== undefined) {
      if (powerSaveBlocker.isStarted(powerBlockerId)) {
        powerSaveBlocker.stop(powerBlockerId);
      }
      powerBlockerId = undefined;
    }
    if (deps.packaged) {
      app.setLoginItemSettings({ openAtLogin: g.launchAtLogin });
    }
  };

  const syncMenu = (): void => {
    const cur = deps.getSettings();
    const nextKey = `${cur.language}|${cur.general.hideMenubarIcon}|${cur.island.enabled}`;
    if (nextKey === menuKey) return;
    menuKey = nextKey;
    const labels = menuLabels(cur.language, app.getLocale());
    installAppMenu(labels, deps.openSettings);
    if (!deps.selfCheck) {
      if (cur.general.hideMenubarIcon) removeMenubar();
      else
        installMenubar(labels, {
          openClient: deps.openClient,
          toggleIsland: deps.toggleIsland,
          islandEnabled: cur.island.enabled,
          islandToggleAllowed: deps.islandAllowed,
          openSettings: deps.openSettings,
          tooltip: deps.tooltip,
        });
    }
    syncDock();
  };

  const stop = (): void => {
    if (
      powerBlockerId !== undefined &&
      powerSaveBlocker.isStarted(powerBlockerId)
    ) {
      powerSaveBlocker.stop(powerBlockerId);
      powerBlockerId = undefined;
    }
    removeMenubar();
  };

  return { syncGeneral, syncMenu, syncDock, stop };
}
