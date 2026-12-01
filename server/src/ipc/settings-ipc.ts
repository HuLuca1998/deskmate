import { type BrowserWindow, ipcMain } from "electron";
import type { Channel } from "../contract/ipc.ts";
import { readFrameStats, readSavedDock } from "../contract/ipc-checks.ts";
import {
  patchSettings,
  readSettings,
  type Settings,
} from "../contract/settings.ts";
import type { JsonFile } from "../store/json-file.ts";

/**
 * 主进程这一头的全部来往。页面交来的东西逐项检查，结果以主进程算的为准，
 * 改过的设置广播给所有窗口（docs/rules/05-electron.md §3）。
 */
export interface IpcDeps {
  settingsFile: JsonFile;
  dockFile: JsonFile;
  windows(): BrowserWindow[];
  /** 主人和版本（app:info） */
  appInfo(): { owner: string; version: string };
  /** 设置变了之后主进程自己要做的事（比如换窗口底色） */
  onSettings(settings: Settings): void;
}

export interface SettingsHub {
  get(): Settings;
  /** 主进程自己改设置（自查脚本用），和页面改走同一条路 */
  patch(patch: unknown): Settings;
}

function handle(
  channel: Channel,
  listener: (...args: unknown[]) => unknown,
): void {
  ipcMain.handle(channel, (_event, ...args: unknown[]) => listener(...args));
}

function on(channel: Channel, listener: (payload: unknown) => void): void {
  ipcMain.on(channel, (_event, payload: unknown) => listener(payload));
}

export function wireIpc(deps: IpcDeps): SettingsHub {
  let settings = readSettings(deps.settingsFile.read());

  const patch = (raw: unknown): Settings => {
    const next = patchSettings(settings, raw);
    if (JSON.stringify(next) === JSON.stringify(settings)) return settings;
    settings = next;
    deps.settingsFile.write(settings);
    deps.onSettings(settings);
    const changed: Channel = "settings:changed";
    for (const win of deps.windows()) {
      if (!win.isDestroyed()) win.webContents.send(changed, settings);
    }
    return settings;
  };

  handle("app:info", () => deps.appInfo());
  handle("settings:get", () => settings);
  handle("settings:patch", (raw) => patch(raw));
  handle("dock:get", () => readSavedDock(deps.dockFile.read()));
  on("dock:save", (raw) => {
    const layout = readSavedDock(raw);
    if (layout) deps.dockFile.write(layout);
  });
  on("diag:frames", (raw) => {
    const stats = readFrameStats(raw);
    if (stats) console.log(`FRAMES ${JSON.stringify(stats)}`);
  });

  return { get: () => settings, patch };
}
