import { contextBridge, ipcRenderer } from "electron";

type MainToRenderer =
  | "island:layout"
  | "stage:layout"
  | "stage:open"
  | "stage:prepare-close"
  | "stage:clear";

const api = {
  hover: (inside: boolean) => ipcRenderer.send("island:hover", inside),
  toggle: () => ipcRenderer.send("island:toggle"),
  stageOpened: () => ipcRenderer.send("stage:opened"),
  stageCloseReady: () => ipcRenderer.send("stage:close-ready"),
  stageClosed: () => ipcRenderer.send("stage:closed"),
  stageCleared: () => ipcRenderer.send("stage:cleared"),
  quit: () => ipcRenderer.send("app:quit"),
  stats: (stats: unknown) => ipcRenderer.send("morph:stats", stats),
  info: (): Promise<string[]> => ipcRenderer.invoke("info:get"),
  on: (channel: MainToRenderer, fn: (payload: unknown) => void) => {
    ipcRenderer.on(channel, (_event, payload: unknown) => fn(payload));
  },
};

contextBridge.exposeInMainWorld("spike", api);

export type SpikeApi = typeof api;
