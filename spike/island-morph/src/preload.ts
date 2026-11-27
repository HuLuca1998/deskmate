import { contextBridge, ipcRenderer } from "electron";

type MainToRenderer =
  | "layout"
  | "morph:open"
  | "morph:reset"
  | "morph:prepare-close";

const api = {
  hover: (inside: boolean) => ipcRenderer.send("island:hover", inside),
  toggle: () => ipcRenderer.send("island:toggle"),
  opened: () => ipcRenderer.send("morph:opened"),
  closeReady: () => ipcRenderer.send("morph:close-ready"),
  closed: () => ipcRenderer.send("morph:closed"),
  quit: () => ipcRenderer.send("app:quit"),
  stats: (stats: unknown) => ipcRenderer.send("morph:stats", stats),
  info: (): Promise<string[]> => ipcRenderer.invoke("info:get"),
  on: (channel: MainToRenderer, fn: (payload: unknown) => void) => {
    ipcRenderer.on(channel, (_event, payload: unknown) => fn(payload));
  },
};

contextBridge.exposeInMainWorld("spike", api);

export type SpikeApi = typeof api;
