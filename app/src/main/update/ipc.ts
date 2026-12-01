import { type BrowserWindow, ipcMain } from "electron";
import type { Channel } from "../../ipc/contract.ts";
import type { Updater } from "./updater.ts";

/** 更新的那几条跨进程消息。页面只能叫这几件事，不带参数，没有可查的输入 */
export function wireUpdateIpc(updater: Updater): void {
  const handle = (channel: Channel, run: () => unknown) =>
    ipcMain.handle(channel, () => run());
  handle("update:get", () => updater.state());
  handle("update:check", () => updater.check());
  handle("update:apply", () => updater.apply());
  handle("update:pause", () => updater.pause());
  handle("update:discard", () => updater.discard());
}

/** 状态变了推给页面 */
export function sendUpdateState(
  windows: BrowserWindow[],
  state: unknown,
): void {
  const channel: Channel = "update:changed";
  for (const win of windows) {
    if (!win.isDestroyed()) win.webContents.send(channel, state);
  }
}
