/**
 * preload：在沙箱里跑，只把 window.deskmate 交给页面，而它只有一件事：
 * 交出本机 HTTP 服务的地址和令牌（docs/rules/15-api.md §1）。别的都走接口和推送。
 * 沙箱里的 preload 不能 require 自己的文件，频道名写死，类型由 Channel 管。
 */
import type { Channel, DeskmateApi } from "../contract/ipc.ts" with {
  "resolution-mode": "import",
};

const { contextBridge, ipcRenderer } =
  require("electron") as typeof import("electron");

const ENDPOINT: Channel = "app:endpoint";

const api: DeskmateApi = {
  getEndpoint: () => ipcRenderer.invoke(ENDPOINT),
};

contextBridge.exposeInMainWorld("deskmate", api);
