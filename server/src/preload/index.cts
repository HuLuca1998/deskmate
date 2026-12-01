/**
 * preload：在沙箱里跑，只把 DeskmateApi 这一个对象交给页面。
 * 沙箱里的 preload 不能 require 自己的文件，所以频道名写死在这里，类型由 Channel 管着。
 */
import type {
  Channel,
  DeskmateApi,
  FrameStats,
} from "../contract/ipc.ts" with { "resolution-mode": "import" };

const { contextBridge, ipcRenderer } =
  require("electron") as typeof import("electron");

function invoke(channel: Channel, ...args: unknown[]): Promise<unknown> {
  return ipcRenderer.invoke(channel, ...args);
}

function send(channel: Channel, ...args: unknown[]): void {
  ipcRenderer.send(channel, ...args);
}

function listen(
  channel: Channel,
  listener: (payload: unknown) => void,
): () => void {
  const handler = (_event: unknown, payload: unknown) => listener(payload);
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
}

const api: DeskmateApi = {
  getAppInfo: () => invoke("app:info"),
  getSettings: () => invoke("settings:get"),
  patchSettings: (patch) => invoke("settings:patch", patch),
  onSettings: (listener) => listen("settings:changed", listener),
  getDock: () => invoke("dock:get"),
  saveDock: (layout) => send("dock:save", layout),
  reportFrames: (stats: FrameStats) => send("diag:frames", stats),
  onCommand: (listener) => listen("ui:command", listener),
  update: {
    get: () => invoke("update:get"),
    check: () => invoke("update:check"),
    apply: () => invoke("update:apply"),
    pause: () => invoke("update:pause"),
    discard: () => invoke("update:discard"),
    onChange: (listener) => listen("update:changed", listener),
  },
};

contextBridge.exposeInMainWorld("deskmate", api);
