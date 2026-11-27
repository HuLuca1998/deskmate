import { contextBridge, ipcRenderer } from "electron";
import type { ClientModel, Settings } from "./model";

type MainToRenderer =
  | "island:layout"
  | "island:force-hover"
  | "stage:open"
  | "stage:prepare-close"
  | "stage:clear";

const api = {
  // 岛
  hover: (inside: boolean) => ipcRenderer.send("island:hover", inside),
  openApp: () => ipcRenderer.send("island:open-app"),
  // 舞台
  stageOpened: () => ipcRenderer.send("stage:opened"),
  stageCloseReady: () => ipcRenderer.send("stage:close-ready"),
  stageClosed: () => ipcRenderer.send("stage:closed"),
  stageCleared: () => ipcRenderer.send("stage:cleared"),
  // 客户端
  model: (): Promise<ClientModel> => ipcRenderer.invoke("model:get"),
  setSettings: (patch: Partial<Settings>) =>
    ipcRenderer.send("settings:set", patch),
  quit: () => ipcRenderer.send("app:quit"),
  // 通用
  stats: (stats: unknown) => ipcRenderer.send("frames:stats", stats),
  on: (channel: MainToRenderer, fn: (payload: unknown) => void) => {
    ipcRenderer.on(channel, (_event, payload: unknown) => fn(payload));
  },
};

contextBridge.exposeInMainWorld("spike", api);

export type SpikeApi = typeof api;
