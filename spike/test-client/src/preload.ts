import { contextBridge, ipcRenderer } from "electron";
import {
  addModule,
  canPlace,
  cellAt,
  firstFree,
  moveModule,
  removeModule,
} from "./grid";
import type { ClientModel, Page, Settings } from "./model";
import {
  CUSTOM_ID,
  RADIUS_RANGE,
  resolveTheme,
  THEMES,
  themeVars,
} from "./themes";

type MainToRenderer =
  | "island:layout"
  | "island:force-hover"
  | "stage:open"
  | "stage:prepare-close"
  | "stage:clear"
  | "panel:docked"
  | "island:drag";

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
  setSettings: (patch: Partial<Settings>): Promise<ClientModel> =>
    ipcRenderer.invoke("settings:set", patch),
  /** 把摆好的布局交给主进程。主进程会再校验一遍，以它返回的为准 */
  applyLayout: (layout: unknown): Promise<ClientModel> =>
    ipcRenderer.invoke("layout:apply", layout),
  resetLayout: (): Promise<ClientModel> => ipcRenderer.invoke("layout:reset"),
  setPage: (page: Page) => ipcRenderer.send("ui:page", page),
  setPinned: (pinned: boolean) => ipcRenderer.send("ui:pin", pinned),
  quit: () => ipcRenderer.send("app:quit"),
  /** 首页进入、退出编辑：编辑期间灵动岛保持展开，等着接拖过来的组件 */
  setEditing: (on: boolean) => ipcRenderer.send("home:editing", on),
  /** 拖着组件出了客户端窗口：把屏幕上的位置告诉主进程，由它转给灵动岛 */
  islandDrag: (drag: {
    phase: "move" | "drop" | "end";
    kind: string;
    x: number;
    y: number;
  }) => ipcRenderer.send("island:drag", drag),
  /** 灵动岛那边：把拖过来的组件放到某一格；拿掉一个模块 */
  islandDrop: (kind: string, cell: { x: number; y: number }) =>
    ipcRenderer.send("island:drop", kind, cell),
  islandRemove: (id: string) => ipcRenderer.send("island:remove", id),
  /** 把一个面板拿出来变成置顶的小窗口；dockPanel 是放回去 */
  floatPanel: (id: string) => ipcRenderer.send("panel:float", id),
  dockPanel: (id: string) => ipcRenderer.send("panel:dock", id),
  /**
   * 摆放的规则。拖动时每动一下都要判断「这里能不能放」，来回问主进程太慢，
   * 所以把同一份纯函数直接给页面用——规则只有 grid.ts 这一处。
   */
  grid: { canPlace, firstFree, addModule, moveModule, removeModule, cellAt },
  /** 主题：内置主题的表，和「由几样颜色推出全部样式变量」的函数 */
  themes: {
    list: THEMES,
    customId: CUSTOM_ID,
    radius: RADIUS_RANGE,
    resolveTheme,
    themeVars,
  },
  // 通用
  stats: (stats: unknown) => ipcRenderer.send("frames:stats", stats),
  on: (channel: MainToRenderer, fn: (payload: unknown) => void) => {
    ipcRenderer.on(channel, (_event, payload: unknown) => fn(payload));
  },
};

contextBridge.exposeInMainWorld("spike", api);

export type SpikeApi = typeof api;
