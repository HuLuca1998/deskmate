import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type * as GlassNative from "@deskmate-spike/glass-native";
import { app, BrowserWindow, ipcMain, screen } from "electron";
import {
  clientRect,
  contains,
  type DisplayInfo,
  type Rect,
  toLocal,
  toScreen,
} from "./geometry";
import {
  addModule,
  backgroundRegion,
  clampGrid,
  GRID,
  GRID_LIMITS,
  isLight,
  moduleRegions,
  type Placed,
  panelSize,
  parseHex,
  type Region,
  refit,
  removeModule,
} from "./grid";
import type {
  ClientModel,
  IslandLayout,
  Material,
  Morph,
  Page,
  Settings,
} from "./model";
import { CATALOG, sampleLayout, validateLayout } from "./modules";
import {
  clampAlpha,
  findTier,
  islandWindowRect,
  menuBarHeight,
  rectInWindow,
  type Size,
  staticTiers,
  type Tier,
  type TierId,
} from "./sizes";
import {
  CUSTOM_ID,
  DEFAULT_CUSTOM,
  isThemeId,
  patchCustom,
  resolveTheme,
  THEMES,
} from "./themes";

/**
 * 三个窗口：
 * - 岛窗口：常驻，只开到当前悬停档那么大。它是唯一会接收点击的覆盖窗口。
 * - 舞台窗口：盖满主屏，形变动画画在里面。**永远点击穿透**，只在动画期间显示。
 * - 客户端窗口：普通窗口，里面可以现场切换岛的尺寸档位和透明度。
 *
 * 第一版只有一层盖满整屏、会切换「接收点击 / 穿透」的窗口。它卡在接收点击的状态时，
 * 整个桌面的点击都被吞掉（2026-11-27 实测把用户桌面卡死）。所以整屏的那一层绝不能接收点击。
 */

type State = "closed" | "opening" | "open" | "closing";

const STATIC = path.join(__dirname, "..", "static");
const PRELOAD = path.join(__dirname, "preload.js");
/** 舞台窗口最多显示这么久，超时强制收起——动画卡住也不会一直盖在屏幕上 */
const STAGE_WATCHDOG_MS = 2500;
/** 手动试用时，连续这么久没有操作就自动退出，防止测试程序被忘在后台 */
const DEFAULT_IDLE_SECONDS = 300;
const TIER_IDS: TierId[] = ["s", "m", "l"];

let islandWin: BrowserWindow | undefined;
let stageWin: BrowserWindow | undefined;
let client: BrowserWindow | undefined;
let state: State = "closed";
let quitting = false;
let display: DisplayInfo;
let stageBounds: Rect;
let restTiers: Tier[] = [];
let pendingTarget: Rect | undefined;
let lastClientBounds: Rect | undefined;
let infoLines: string[] = [];
let watchdog: NodeJS.Timeout | undefined;
let idleTimer: NodeJS.Timeout | undefined;
let idleSeconds = 0;
const settings: Settings = {
  restId: "m",
  cols: 6,
  rows: 2,
  alpha: 0.7,
  material: "web",
  background: null,
  theme: "midnight",
  custom: { ...DEFAULT_CUSTOM },
  camera: false,
};
/**
 * 模拟的刘海摄像头有多宽。按 14 英寸 MacBook Pro 的刘海估的，没在真机上量过：
 * 真机上要读系统给的刘海两侧的可用区域（NSScreen 的 auxiliaryTopLeftArea / RightArea），见 adr-002 第 5 条。
 */
const CAMERA_WIDTH = 188;
const MATERIALS: Material[] = ["web", "regular", "clear", "blur"];
/** 原生毛玻璃模块。加载不上（比如没编译）时为空，材质只能用网页那一种 */
let glass: typeof GlassNative | undefined;
let glassNote = "";
/** 鼠标是不是在岛上 */
let islandHovered = false;
/** 岛是不是被固定成展开的样子 */
let pinned = false;
/** 岛现在是不是展开着——玻璃块跟着它淡入淡出 */
let islandExpanded = false;
/** 用户摆好的模块 */
let layout: Placed[] = [];
let page: Page = "home";
/** 自测、截图、基准这类脚本在跑 */
let scripted = false;
/** 客户端的首页正在编辑：岛保持展开、接收鼠标，等着接拖过来的组件 */
let islandEditing = false;
/** 进入编辑之前岛是不是固定展开的，退出编辑时恢复 */
let pinnedBeforeEdit = false;
/**
 * 组件库里的组件放到岛上时对应岛上的哪种模块。岛上的格子少、模块小，
 * 所以只收一部分，而且同一个组件在岛上是更小的样子（不在表里的拖过来会被拒绝）。
 */
const ISLAND_KIND: Record<string, string> = {
  "t-moon": "dnd",
  "t-spark": "assistant",
  "t-bell": "notify",
  "t-calendar": "calendar",
  "t-eye": "readonly",
  pr: "pr",
  mail: "mail",
  agents: "status",
  approve: "todo",
};
/** 设置和布局存在这里，重启后还在。在用户数据目录里，不进仓库 */
let stateFile = "";

function loadGlass(): void {
  try {
    glass = require("@deskmate-spike/glass-native") as typeof GlassNative;
    const info = glass.describe();
    glassNote = info.glassAvailable
      ? `原生毛玻璃可用：系统 ${info.osVersion} 有液态玻璃`
      : `原生毛玻璃可用：系统 ${info.osVersion} 没有液态玻璃，会退回经典毛玻璃`;
  } catch (err) {
    glass = undefined;
    glassNote = `原生毛玻璃模块没加载上：${err instanceof Error ? err.message : String(err)}`;
  }
}

/** 岛展开或收起（鼠标在上面，或被固定）：通知原生层把玻璃块淡入或淡出 */
function syncExpanded(): void {
  const expanded = islandHovered || pinned;
  if (expanded === islandExpanded) return;
  islandExpanded = expanded;
  if (!glass || !islandWin || settings.material === "web") return;
  glass.setVisible(islandWin.getNativeWindowHandle(), expanded, 180);
}

function loadState(): void {
  try {
    const saved = JSON.parse(fs.readFileSync(stateFile, "utf8")) as {
      settings?: Record<string, unknown>;
      layout?: unknown;
    };
    patchSettings(saved.settings ?? {});
    layout = validateLayout(saved.layout, settings.cols, settings.rows);
    console.log(`STATE 读到存盘：${layout.length} 个模块`);
  } catch {
    layout = sampleLayout(settings.cols, settings.rows);
  }
}

function saveState(): void {
  if (!stateFile) return;
  try {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(stateFile, JSON.stringify({ settings, layout }, null, 2));
  } catch (err) {
    console.error("STATE 存盘失败", err);
  }
}

/** 把一份来路不明的设置合进来，每一项都检查过才收 */
function patchSettings(patch: Record<string, unknown>): void {
  if (isTierId(patch.restId)) settings.restId = patch.restId;
  if (typeof patch.cols === "number" || typeof patch.rows === "number") {
    const next = clampGrid(
      typeof patch.cols === "number" ? patch.cols : settings.cols,
      typeof patch.rows === "number" ? patch.rows : settings.rows,
    );
    settings.cols = next.cols;
    settings.rows = next.rows;
  }
  if (MATERIALS.includes(patch.material as Material)) {
    settings.material = patch.material as Material;
  }
  if (patch.background === null) settings.background = null;
  if (typeof patch.background === "string" && parseHex(patch.background)) {
    settings.background = patch.background.toLowerCase();
  }
  if (typeof patch.alpha === "number") {
    settings.alpha = clampAlpha(patch.alpha);
  }
  if (isThemeId(patch.theme)) settings.theme = patch.theme;
  if (typeof patch.camera === "boolean") settings.camera = patch.camera;
  if (patch.custom !== undefined) {
    settings.custom = patchCustom(settings.custom, patch.custom);
  }
}

function isTierId(value: unknown): value is TierId {
  return TIER_IDS.includes(value as TierId);
}

/**
 * 岛上宠物画布的大小：岛高的 0.95 倍（规范 11-assets §3）。
 * 身体只占画布的六成（上面留给天线和感叹号），这样身体不到岛高的六成，上下都留点空。
 */
function petSize(restHeight: number): number {
  return Math.round(restHeight * 0.95);
}

/** 宠物身体的宽度：画布的六成 */
const PET_BODY = 0.6;

function current(): { rest: Tier; panel: Size; win: Rect } {
  const tier = findTier(restTiers, settings.restId);
  // 有摄像头挡着时，岛收起时要比摄像头宽出两翼，宠物才有地方待：每翼至少 3.2 个身体宽
  const wing = Math.ceil(petSize(tier.height) * PET_BODY * 3.2);
  const rest = settings.camera
    ? { ...tier, width: Math.max(tier.width, CAMERA_WIDTH + wing * 2) }
    : tier;
  // 展开面板顶上那一行和收起时一样高，也不会比收起时更窄
  const panel = panelSize(
    settings.cols,
    settings.rows,
    rest.height,
    rest.width,
  );
  return { rest, panel, win: islandWindowRect(display, rest, panel) };
}

/** 岛收起时在屏幕上的位置，形变从这里长出来、缩回这里 */
function islandOnScreen(): Rect {
  const { rest, win } = current();
  const actual = islandWin?.getBounds() ?? win;
  return toScreen(rectInWindow(win, rest), actual);
}

function model(): ClientModel {
  return {
    settings: { ...settings },
    staticTiers: restTiers,
    grid: { ...GRID, ...GRID_LIMITS },
    panel: current().panel,
    glass: { loaded: glass !== undefined, note: glassNote },
    layout,
    catalog: CATALOG,
    page,
    scripted,
    pinned,
    info: infoLines,
  };
}

/** 把当前设置应用到岛窗口 */
function applySettings(): void {
  if (!islandWin) return;
  const { rest, panel, win } = current();
  islandWin.setBounds(win);
  // 网格改小了的话，先把放不下的模块挪一挪
  layout = refit(layout, settings.cols, settings.rows);
  const activeTheme = resolveTheme(settings.theme, settings.custom);
  const islandLayout: IslandLayout = {
    rest: rectInWindow(win, rest),
    hover: rectInWindow(win, panel),
    alpha: settings.alpha,
    grid: { ...GRID, cols: settings.cols, rows: settings.rows },
    modules: layout,
    catalog: CATALOG,
    pinned,
    editing: islandEditing,
    glass: glass !== undefined && settings.material !== "web",
    background: settings.background,
    lightBackground:
      settings.background !== null && isLight(settings.background),
    camera: settings.camera ? CAMERA_WIDTH : 0,
    petSize: petSize(rest.height),
    accent: activeTheme.accent,
    ok: activeTheme.ok,
    danger: activeTheme.danger,
  };
  islandWin.webContents.send("island:layout", islandLayout);
  if (glass) {
    const handle = islandWin.getNativeWindowHandle();
    if (settings.material === "web") {
      glass.clear(handle);
    } else {
      // 玻璃块垫在和模块一模一样的位置上；背景色块排在最前，垫在玻璃下面
      const regions: Region[] = moduleRegions(
        layout,
        settings.cols,
        islandLayout.hover,
        rest.height,
      );
      const background = settings.background
        ? backgroundRegion(islandLayout.hover, settings.background)
        : undefined;
      if (background) regions.unshift(background);
      const result = glass.setRegions(
        handle,
        regions,
        settings.material,
        islandExpanded,
      );
      console.log(
        `GLASS 材质=${settings.material} 实际=${result.kind} 块数=${result.count}`,
      );
    }
  }
  console.log(
    `SETTINGS 模块=${layout.length} 静态=${rest.label}(${rest.width}x${rest.height}) 面板=${settings.cols}列x${settings.rows}行(${panel.width}x${panel.height}) 透明度=${Math.round(settings.alpha * 100)}% 材质=${settings.material} 背景=${settings.background ?? "透明"} 岛窗口=${win.width}x${win.height}`,
  );
}

function overlayOptions(
  bounds: Rect,
): Electron.BrowserWindowConstructorOptions {
  return {
    ...bounds,
    frame: false,
    transparent: true,
    hasShadow: false,
    show: false,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    roundedCorners: false,
    // island-placement 包测出来的关键选项：没有它，macOS 会把窗口推到菜单栏下方
    enableLargerThanScreen: true,
    type: "panel",
    // sandbox 关掉是因为 preload 要引用 grid.ts 里的摆放规则；
    // 正式实现应当把页面脚本打包，而不是关沙箱
    webPreferences: {
      preload: PRELOAD,
      backgroundThrottling: false,
      sandbox: false,
    },
  };
}

function raise(win: BrowserWindow): void {
  // 比菜单栏高三级，够压在菜单栏之上，又不至于盖住系统级的界面
  win.setAlwaysOnTop(true, "main-menu", 3);
  win.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  });
}

function createIslandWindow(): BrowserWindow {
  const win = new BrowserWindow(overlayOptions(current().win));
  raise(win);
  // 岛以外的透明区域点击穿透；鼠标进入岛时由渲染层通知关闭穿透。
  // 这个窗口只有悬停档那么大，就算穿透状态出错，也只影响屏幕顶部正中这一小块。
  win.setIgnoreMouseEvents(true, { forward: true });
  win.on("closed", () => {
    islandWin = undefined;
  });
  return win;
}

function createStageWindow(): BrowserWindow {
  const win = new BrowserWindow(overlayOptions(display.bounds));
  raise(win);
  // 永远穿透，全程不再改动
  win.setIgnoreMouseEvents(true);
  win.on("closed", () => {
    stageWin = undefined;
  });
  return win;
}

function createClient(): BrowserWindow {
  const win = new BrowserWindow({
    ...clientRect(display),
    show: false,
    titleBarStyle: "hidden",
    trafficLightPosition: { x: 18, y: 15 },
    // 客户端不用玻璃态（用户 2026-11-30 定）。底色先铺成深色，免得页面画出来之前闪一下白
    backgroundColor: resolveTheme(settings.theme, settings.custom).bg,
    webPreferences: { preload: PRELOAD, sandbox: false },
  });
  win.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    void closeClient();
  });
  win.on("closed", () => {
    client = undefined;
  });
  return win;
}

/**
 * 退出测试程序。不用 app.quit()：它只是「请每个窗口关闭」，实测客户端窗口关掉了、
 * 岛窗口却留在屏幕上，再点岛上的按钮就会去操作一个已销毁的窗口而报错。
 */
/** 组件库：编辑首页时出现的一个单独的小窗口 */
let libraryWin: BrowserWindow | undefined;
/** 拖组件时画影子的那一层：盖满整屏、透明、永远点击穿透，只在拖的时候显示 */
let dragWin: BrowserWindow | undefined;
let dragHide: NodeJS.Timeout | undefined;
/** 首页在客户端窗口里的位置和当前的倍数，由客户端报上来 */
let homeGeom: (Rect & { scale: number }) | undefined;

/**
 * 画影子的那一层。它盖满整屏，所以必须守住那条硬约束（见 adr-002）：
 * 永远点击穿透，从不切换成接收点击；不能获得焦点；用完就藏。
 */
function ensureDragWin(): BrowserWindow {
  if (dragWin && !dragWin.isDestroyed()) return dragWin;
  const win = new BrowserWindow({
    ...display.bounds,
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    focusable: false,
    resizable: false,
    skipTaskbar: true,
    enableLargerThanScreen: true,
    webPreferences: { preload: PRELOAD, sandbox: false },
  });
  win.setIgnoreMouseEvents(true);
  win.setAlwaysOnTop(true, "pop-up-menu");
  win.loadFile(path.join(STATIC, "drag.html"));
  dragWin = win;
  return win;
}

/** 打开组件库窗口：贴着客户端窗口的右边，放不下就靠屏幕右边 */
function openLibrary(): void {
  if (libraryWin && !libraryWin.isDestroyed()) {
    libraryWin.show();
    return;
  }
  const size = { width: 470, height: 640 };
  const area = display.workArea;
  const beside = client?.getBounds();
  const x = Math.min(
    beside ? beside.x + beside.width + 12 : area.x + area.width,
    area.x + area.width - size.width - 12,
  );
  const win = new BrowserWindow({
    x,
    y: Math.max(beside?.y ?? area.y + 60, area.y + 12),
    ...size,
    minWidth: 400,
    minHeight: 360,
    show: false,
    frame: false,
    alwaysOnTop: true,
    fullscreenable: false,
    backgroundColor: resolveTheme(settings.theme, settings.custom).bg,
    webPreferences: { preload: PRELOAD, sandbox: false },
  });
  win.setAlwaysOnTop(true, "floating");
  libraryWin = win;
  win.once("ready-to-show", () => win.show());
  win.on("closed", () => {
    libraryWin = undefined;
    // 直接把组件库窗口关掉，也算摆好了
    if (!quitting && islandEditing) setEditing(false);
  });
  win.loadFile(path.join(STATIC, "client.html"), {
    query: { solo: "library" },
  });
}

/**
 * 进入、退出「编辑首页」。编辑期间：组件库窗口开着；灵动岛保持展开并接收鼠标，
 * 等着接拖过来的组件；画影子的那一层提前备好。
 */
function setEditing(next: boolean): void {
  if (next === islandEditing) return;
  if (next) pinnedBeforeEdit = pinned;
  islandEditing = next;
  pinned = next ? true : pinnedBeforeEdit;
  islandWin?.setIgnoreMouseEvents(next ? false : !islandHovered, {
    forward: true,
  });
  if (next) {
    openLibrary();
    ensureDragWin();
  } else {
    libraryWin?.close();
    dragWin?.hide();
  }
  if (client && !client.isDestroyed()) {
    client.webContents.send("home:editing", next);
  }
  applySettings();
  syncExpanded();
}

/** 拿出来单独置顶的面板：面板的名字 → 它的窗口 */
const floats = new Map<string, BrowserWindow>();
/** 各个面板拿出来时窗口的大小 */
const FLOAT_SIZES: Record<string, Size> = {
  home: { width: 880, height: 600 },
  chat: { width: 380, height: 540 },
  tasks: { width: 360, height: 380 },
  layout: { width: 860, height: 600 },
};

/**
 * 把一个面板拿出来，变成一个单独的小窗口，固定在所有窗口之上。
 * 窗口里装的是同一份页面，只画这一个面板；关掉它，面板回到客户端里。
 */
function floatPanel(id: string): BrowserWindow | undefined {
  const size = FLOAT_SIZES[id];
  if (!size) return undefined;
  const existing = floats.get(id);
  if (existing && !existing.isDestroyed()) {
    existing.focus();
    return existing;
  }
  // 贴着屏幕右上角往里摆，多个窗口错开一点
  const offset = floats.size * 28;
  const win = new BrowserWindow({
    x: display.workArea.x + display.workArea.width - size.width - 24 - offset,
    y: display.workArea.y + 24 + offset,
    ...size,
    minWidth: 280,
    minHeight: 200,
    show: false,
    frame: false,
    alwaysOnTop: true,
    fullscreenable: false,
    backgroundColor: resolveTheme(settings.theme, settings.custom).bg,
    webPreferences: { preload: PRELOAD, sandbox: false },
  });
  win.setAlwaysOnTop(true, "floating");
  floats.set(id, win);
  win.once("ready-to-show", () => win.show());
  win.on("closed", () => {
    floats.delete(id);
    if (quitting) return;
    if (client && !client.isDestroyed()) {
      client.webContents.send("panel:docked", id);
    }
  });
  win.loadFile(path.join(STATIC, "client.html"), { query: { solo: id } });
  console.log(`FLOAT ${id} ${size.width}x${size.height} 置顶`);
  return win;
}

function shutdown(): void {
  quitting = true;
  clearTimeout(watchdog);
  clearTimeout(idleTimer);
  for (const win of [
    stageWin,
    islandWin,
    client,
    libraryWin,
    dragWin,
    ...floats.values(),
  ]) {
    if (win && !win.isDestroyed()) win.destroy();
  }
  app.exit(0);
}

/** 有操作就重新计时：只有连续这么久没人碰，才自动退出 */
function touch(): void {
  if (idleSeconds <= 0) return;
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    console.log(`连续 ${idleSeconds} 秒没有操作，自动退出`);
    shutdown();
  }, idleSeconds * 1000);
}

function showStage(): void {
  if (!stageWin) return;
  stageWin.showInactive();
  // 岛压在舞台之上：形变的底块从岛的背后长出来，岛上的字不会被盖住
  islandWin?.moveTop();
  clearTimeout(watchdog);
  watchdog = setTimeout(forceSettle, STAGE_WATCHDOG_MS);
}

function hideStage(): void {
  clearTimeout(watchdog);
  watchdog = undefined;
  stageWin?.hide();
}

/** 动画没有按时走完：直接跳到终态，把舞台收起来 */
function forceSettle(): void {
  console.log(`WATCHDOG 舞台超时，强制收起（state=${state}）`);
  if (state === "opening" && client && pendingTarget) {
    client.setBounds(pendingTarget);
    client.show();
    state = "open";
  } else if (state === "closing") {
    client?.hide();
    state = "closed";
  }
  stageWin?.webContents.send("stage:clear");
  hideStage();
}

function morph(target: Rect, snapshot?: string): Morph {
  return {
    island: toLocal(islandOnScreen(), stageBounds),
    target: toLocal(target, stageBounds),
    model: model(),
    snapshot,
  };
}

function openClient(): void {
  if (!stageWin || !client) return;
  if (state === "open") {
    client.show();
    return;
  }
  if (state !== "closed") return;
  const target = lastClientBounds ?? clientRect(display);
  if (!contains(stageBounds, target)) {
    // 窗口上次被拖到了别的屏幕：舞台画不到那里，直接显示
    client.setBounds(target);
    client.show();
    state = "open";
    return;
  }
  state = "opening";
  pendingTarget = target;
  showStage();
  stageWin.webContents.send("stage:open", morph(target));
}

async function finishOpen(): Promise<void> {
  if (state !== "opening" || !stageWin || !client || !pendingTarget) return;
  client.setBounds(pendingTarget);
  client.show();
  state = "open";
  // 等真窗口画出第一帧，再撤掉舞台上的假窗口，避免露底，同时与面板入场无缝衔接
  await delay(55);
  stageWin.webContents.send("stage:clear");
}

async function closeClient(): Promise<void> {
  if (state !== "open" || !stageWin || !client) return;
  const bounds = client.getBounds();
  lastClientBounds = bounds;
  if (!contains(stageBounds, bounds)) {
    client.hide();
    state = "closed";
    return;
  }
  state = "closing";
  // 抓一帧当前真窗口画面贴到舞台上，关闭收缩时内容不会一帧闪没
  let snapshot: string | undefined;
  try {
    const img = await client.webContents.capturePage();
    if (!img.isEmpty()) {
      snapshot = `data:image/jpeg;base64,${img.toJPEG(76).toString("base64")}`;
    }
  } catch {
    snapshot = undefined;
  }
  if (state !== "closing" || !stageWin) return;
  showStage();
  stageWin.webContents.send("stage:prepare-close", morph(bounds, snapshot));
}

function wireIpc(): void {
  ipcMain.on("island:hover", (_event, inside: boolean) => {
    touch();
    // 编辑期间岛一直接收鼠标（删除按钮要能点）；平时只有鼠标在岛上才接收
    islandWin?.setIgnoreMouseEvents(islandEditing ? false : !inside, {
      forward: true,
    });
    islandHovered = inside === true;
    syncExpanded();
  });
  ipcMain.on("island:open-app", () => {
    touch();
    openClient();
  });
  ipcMain.on("stage:opened", () => {
    void finishOpen();
  });
  ipcMain.on("stage:close-ready", () => {
    if (state === "closing") client?.hide();
  });
  ipcMain.on("stage:closed", () => {
    if (state !== "closing") return;
    state = "closed";
    stageWin?.webContents.send("stage:clear");
  });
  // 舞台已经清空并画过一帧：这时再藏窗口，下次显示不会闪出旧画面
  ipcMain.on("stage:cleared", () => {
    if (state === "open" || state === "closed") hideStage();
  });
  ipcMain.on("frames:stats", (_event, stats: unknown) => {
    console.log(`FRAMES ${JSON.stringify(stats)}`);
  });
  ipcMain.handle("model:get", () => model());
  ipcMain.handle("settings:set", (_event, payload: unknown) => {
    touch();
    patchSettings((payload ?? {}) as Record<string, unknown>);
    applySettings();
    saveState();
    return model();
  });
  ipcMain.handle("layout:apply", (_event, payload: unknown) => {
    touch();
    layout = validateLayout(payload, settings.cols, settings.rows);
    applySettings();
    saveState();
    return model();
  });
  ipcMain.handle("layout:reset", () => {
    touch();
    layout = sampleLayout(settings.cols, settings.rows);
    applySettings();
    saveState();
    return model();
  });
  ipcMain.on("ui:page", (_event, next: unknown) => {
    touch();
    if (next === "home" || next === "layout" || next === "settings") {
      page = next;
    }
  });
  ipcMain.on("home:geom", (_event, geom: unknown) => {
    if (typeof geom !== "object" || geom === null) return;
    const g = geom as Record<string, unknown>;
    const nums = [g.x, g.y, g.width, g.height, g.scale];
    if (!nums.every((n) => typeof n === "number" && Number.isFinite(n))) return;
    homeGeom = geom as Rect & { scale: number };
  });
  ipcMain.on("home:editing", (_event, on: unknown) => {
    touch();
    setEditing(on === true);
  });
  // 有人拖着一个组件（从组件库窗口，或从客户端的首页拖出了窗口）。
  // x、y 是屏幕上的位置：换算之后分别转给影子那一层、灵动岛和客户端的首页。
  ipcMain.on("island:drag", (_event, drag: unknown) => {
    touch();
    if (typeof drag !== "object" || drag === null) return;
    const d = drag as Record<string, unknown>;
    if (typeof d.x !== "number" || typeof d.y !== "number") return;
    if (typeof d.kind !== "string" || typeof d.phase !== "string") return;
    const point = { x: d.x, y: d.y, width: 0, height: 0 };
    const islandBounds = islandWin?.getBounds();
    const overIsland =
      islandBounds !== undefined && contains(islandBounds, point);
    const live = d.phase === "move" || d.phase === "drop";

    // 影子：画在盖满整屏、永远点击穿透的那一层上，所以跨窗口拖的时候它一直跟着鼠标
    if (d.overlay === true) {
      const ghost = ensureDragWin();
      if (live && !ghost.isVisible()) ghost.showInactive();
      // 影子现在在谁上面，就变成谁那里的大小和样子：
      // 岛上是岛上那种小模块；首页上是首页当时的倍数；别处是原始大小
      let over: "island" | "home" | "free" = "free";
      let scale = 1;
      if (overIsland) {
        over = "island";
      } else if (homeGeom && client?.isVisible()) {
        const origin = client.getContentBounds();
        const home = {
          x: origin.x + homeGeom.x,
          y: origin.y + homeGeom.y,
          width: homeGeom.width,
          height: homeGeom.height,
        };
        if (contains(home, point)) {
          over = "home";
          scale = homeGeom.scale;
        }
      }
      ghost.webContents.send("drag:ghost", {
        phase: d.phase,
        kind: d.kind,
        over,
        scale,
        // 岛上对应的那种模块；岛上不收这个组件的话是空
        island:
          CATALOG.find((c) => c.kind === ISLAND_KIND[d.kind as string]) ?? null,
        x: d.x - display.bounds.x,
        y: d.y - display.bounds.y,
        theme: settings.theme,
        custom: settings.custom,
      });
      clearTimeout(dragHide);
      // 松手之后留一小会儿给影子播完收尾；拖着不动超过十秒也收掉，免得它留在屏幕上
      dragHide = setTimeout(
        () => {
          if (!ghost.isDestroyed()) ghost.hide();
        },
        live && d.phase === "move" ? 10_000 : 220,
      );
    }

    // 灵动岛：鼠标在它上面才算数，不在就让它把「放在这里」的框收起来
    if (islandWin && islandBounds) {
      islandWin.webContents.send("island:drag", {
        phase: live && !overIsland ? "end" : d.phase,
        kind: ISLAND_KIND[d.kind] ?? null,
        x: d.x - islandBounds.x,
        y: d.y - islandBounds.y,
      });
    }
    // 客户端的首页：只管从组件库窗口拖过来的；岛盖在上面时让给岛
    if (d.from === "library" && client && !client.isDestroyed()) {
      const bounds = client.getContentBounds();
      client.webContents.send("home:drag", {
        phase: live && overIsland ? "end" : d.phase,
        kind: d.kind,
        x: d.x - bounds.x,
        y: d.y - bounds.y,
      });
    }
  });
  ipcMain.on("island:drop", (_event, kind: unknown, cell: unknown) => {
    touch();
    const entry = CATALOG.find((c) => c.kind === kind);
    if (!entry || typeof cell !== "object" || cell === null) return;
    const { x, y } = cell as Record<string, unknown>;
    if (typeof x !== "number" || typeof y !== "number") return;
    const next = addModule(layout, entry, settings.cols, settings.rows, {
      x,
      y,
    });
    if (!next) return;
    layout = next;
    applySettings();
    saveState();
  });
  ipcMain.on("island:remove", (_event, id: unknown) => {
    touch();
    if (typeof id !== "string") return;
    layout = removeModule(layout, id);
    applySettings();
    saveState();
  });
  ipcMain.on("panel:float", (_event, id: unknown) => {
    touch();
    if (typeof id === "string") floatPanel(id);
  });
  ipcMain.on("panel:dock", (_event, id: unknown) => {
    touch();
    if (typeof id === "string") floats.get(id)?.close();
  });
  ipcMain.on("ui:pin", (_event, next: unknown) => {
    touch();
    pinned = next === true;
    applySettings();
    syncExpanded();
  });
  ipcMain.on("app:quit", () => shutdown());
}

function argValue(name: string): string | undefined {
  const prefix = `--${name}=`;
  const arg = process.argv.find((a) => a.startsWith(prefix));
  return arg?.slice(prefix.length);
}

function capture(file: string, region: Rect): Promise<void> {
  const r = `${region.x},${region.y},${region.width},${region.height}`;
  return new Promise((resolve) => {
    execFile("screencapture", ["-x", "-R", r, file], () => resolve());
  });
}

/**
 * --selftest=<目录>：不靠肉眼确认画面。
 * 先依次切到静态 3 档、悬停 3 档各截一张静止画面，再开一次、关一次窗。
 */
async function selftest(dir: string): Promise<void> {
  const largestRest = findTier(restTiers, "l");
  const largest = islandWindowRect(
    display,
    largestRest,
    panelSize(
      GRID_LIMITS.maxCols,
      GRID_LIMITS.maxRows,
      largestRest.height,
      largestRest.width,
    ),
  );
  const top: Rect = {
    x: largest.x - 30,
    y: largest.y,
    width: largest.width + 60,
    height: largest.height + 30,
  };
  const shot = (name: string, region: Rect) =>
    capture(path.join(dir, `${name}.png`), region);
  const hoverShot = async (name: string) => {
    pinned = true;
    applySettings();
    syncExpanded();
    await delay(900);
    await shot(name, top);
    pinned = false;
    applySettings();
    syncExpanded();
    await delay(500);
  };

  for (const id of TIER_IDS) {
    settings.restId = id;
    applySettings();
    await delay(600);
    await shot(`static-${id}`, top);
  }
  settings.restId = "m";
  for (const [cols, rows] of [
    [4, 1],
    [6, 2],
    [8, 3],
    [10, 6],
  ] as const) {
    settings.cols = cols;
    settings.rows = rows;
    await hoverShot(`grid-${cols}x${rows}`);
  }
  settings.cols = 6;
  settings.rows = 2;
  settings.alpha = 0.4;
  await hoverShot("grid-6x2-alpha40");
  settings.alpha = 0.7;
  if (glass) {
    for (const material of ["regular", "clear", "blur"] as const) {
      settings.material = material;
      await hoverShot(`glass-${material}`);
    }
    settings.material = "regular";
    settings.cols = 8;
    settings.rows = 3;
    settings.alpha = 0.3;
    await hoverShot("glass-regular-8x3-alpha30");
    settings.background = "#ffffff";
    await hoverShot("glass-regular-bg-white");
    settings.background = "#1d3a8a";
    await hoverShot("glass-regular-bg-blue");
    settings.material = "web";
    await hoverShot("web-bg-blue");
    settings.background = null;
    settings.cols = 6;
    settings.rows = 2;
    settings.alpha = 0.7;
    settings.material = "web";
  }
  applySettings();
  await delay(300);

  const target = clientRect(display);
  const whole: Rect = {
    x: target.x - 60,
    y: display.bounds.y,
    width: target.width + 120,
    height: target.y + target.height + 60 - display.bounds.y,
  };
  // 换成 8×3 的网格，给拖放留出空位；客户端重新读一遍数据
  settings.cols = 8;
  settings.rows = 3;
  layout = sampleLayout(8, 3);
  applySettings();
  client?.webContents.reload();
  await delay(600);

  await shellShots(dir);
  await shot("client-open", whole);
  await e2e();
  await shot("client-after-e2e", whole);
  console.log(
    `SELFTEST open state=${state} client=${client?.isVisible()} stage=${stageWin?.isVisible()}`,
  );
  closeClient();
  await delay(1400);
  await shot("client-closed", whole);
  console.log(
    `SELFTEST closed state=${state} client=${client?.isVisible()} stage=${stageWin?.isVisible()}`,
  );
}

/**
 * 在客户端窗口里模拟真实的鼠标操作，把拖放、添加、删除各走一遍，
 * 每一步都去核对主进程里的布局是不是变成了预期的样子。
 */
async function e2e(): Promise<void> {
  const wc = client?.webContents;
  if (!wc) return;
  const step = GRID.cell + GRID.gap;
  let failed = 0;

  const rectOf = (selector: string): Promise<Rect | null> =>
    wc.executeJavaScript(
      `(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      })()`,
    ) as Promise<Rect | null>;
  const center = (r: Rect) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
  const send = (
    type: "mouseDown" | "mouseMove" | "mouseUp",
    at: { x: number; y: number },
  ) =>
    wc.sendInputEvent({
      type,
      x: Math.round(at.x),
      y: Math.round(at.y),
      button: "left",
      clickCount: 1,
    });
  const dragTo = async (
    from: { x: number; y: number },
    to: { x: number; y: number },
  ) => {
    send("mouseMove", from);
    send("mouseDown", from);
    for (let i = 1; i <= 12; i++) {
      send("mouseMove", {
        x: from.x + ((to.x - from.x) * i) / 12,
        y: from.y + ((to.y - from.y) * i) / 12,
      });
      await delay(16);
    }
    send("mouseUp", to);
    await delay(350);
  };
  const click = async (at: { x: number; y: number }) => {
    send("mouseMove", at);
    send("mouseDown", at);
    send("mouseUp", at);
    await delay(350);
  };
  const check = (name: string, ok: boolean) => {
    if (!ok) failed++;
    console.log(`E2E ${ok ? "通过" : "失败"} ${name}`);
  };
  const at = (kind: string) => layout.find((m) => m.kind === kind);

  const gridRect = await rectOf(".ed-grid");
  const canvas = await rectOf(".ed-canvas");
  const calendar = await rectOf('.gal-item[data-kind="calendar"] .gal-preview');
  if (!gridRect || !canvas || !calendar) {
    console.log("E2E 失败 找不到画布或模块库");
    return;
  }
  const cellCenter = (x: number, y: number) => ({
    x: gridRect.x + x * step + GRID.cell / 2,
    y: gridRect.y + y * step + GRID.cell / 2,
  });
  const before = layout.length;

  // 1. 从模块库拖一个「日历」到 (5, 2)
  await dragTo(center(calendar), cellCenter(5, 2));
  let cal = at("calendar");
  check(
    "从模块库拖进网格",
    layout.length === before + 1 && cal?.x === 5 && cal?.y === 2,
  );

  // 2. 把它挪到 (7, 2)
  await dragTo(cellCenter(5, 2), cellCenter(7, 2));
  cal = at("calendar");
  check("在网格里拖着换位置", cal?.x === 7 && cal?.y === 2);

  // 3. 往已经有模块的格子上拖：应该弹回去，布局不变
  await dragTo(cellCenter(7, 2), cellCenter(2, 0));
  cal = at("calendar");
  check(
    "拖到被占的格子上会弹回",
    layout.length === before + 1 && cal?.x === 7 && cal?.y === 2,
  );

  // 4. 点模块右上角的叉删除
  const del = await rectOf(`.ed-mod[data-id="${cal?.id ?? ""}"] .ed-del`);
  if (del) await click(center(del));
  check(
    "点叉删除",
    del !== null && layout.length === before && !at("calendar"),
  );

  // 5. 把「通知」拖出画布删除
  const notify = at("notify");
  if (notify) {
    await dragTo(cellCenter(notify.x, notify.y), {
      x: canvas.x + canvas.width / 2,
      y: canvas.y + canvas.height + 30,
    });
  }
  check(
    "拖出画布删除",
    notify !== undefined && layout.length === before - 1 && !at("notify"),
  );

  // 6. 点一下模块库里的「只看不动」，放到第一个空位
  const readonly = await rectOf('.gal-item[data-kind="readonly"] .gal-preview');
  if (readonly) await click(center(readonly));
  const added = at("readonly");
  check(
    "点模块库添加到第一个空位",
    added !== undefined &&
      layout.length === before &&
      added.x === 2 &&
      added.y === 2,
  );

  console.log(`E2E 结束：${failed === 0 ? "全部通过" : `${failed} 项失败`}`);
}

/**
 * 把一个窗口自己的画面存成图片。不截屏幕：窗口被别的程序挡住时照样截得到，
 * 也不会把用户屏幕上别的东西截进来。
 */
async function snap(
  win: BrowserWindow | undefined,
  file: string,
): Promise<void> {
  if (!win || win.isDestroyed()) return;
  const image = await win.webContents.capturePage();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, image.toPNG());
}

/** 在岛窗口里量 1.5 秒的帧间隔，返回中位数、95 分位、最大值（毫秒） */
const PET_FRAMES = `new Promise((done) => {
  const t = []; let last = performance.now(); const end = last + 1500;
  const tick = (now) => { t.push(now - last); last = now; if (now < end) requestAnimationFrame(tick); else {
    const a = t.slice(3).sort((x, y) => x - y); const q = (p) => +a[Math.min(a.length - 1, Math.floor(a.length * p))].toFixed(1);
    done({ p50: q(0.5), p95: q(0.95), max: q(1) }); } };
  requestAnimationFrame(tick);
})`;

/**
 * --shots=<目录>：只截客户端外壳。三个版本各截一张首页、一张布局页，
 * 截的是窗口实际所在的位置，十几秒跑完，改了样式就用它自查。
 * 跑完客户端停在布局页、深色、开着的状态。
 */
async function shellShots(dir: string): Promise<void> {
  page = "home";
  settings.theme = "midnight";
  client?.webContents.reload();
  await delay(600);
  openClient();
  await delay(1500);
  // 岛上的宠物：六种状态各点出来存一张（岛窗口是透明的，岛以外的地方会是白的）
  for (let n = 0; n < 6; n++) {
    const state = await islandWin?.webContents.executeJavaScript(
      `document.querySelector('#pet-stage .pet')?.dataset.state`,
    );
    await delay(900);
    await snap(islandWin, path.join(dir, `pet-${n}-${state}.png`));
    // 这个状态下岛窗口 1.5 秒的帧耗时（宠物在走、在做动作），打在 FRAMES pet-<状态> 那一行
    const frames: unknown =
      await islandWin?.webContents.executeJavaScript(PET_FRAMES);
    console.log(`FRAMES pet-${state} ${JSON.stringify(frames)}`);
    await islandWin?.webContents.executeJavaScript(
      `document.querySelector('#pet-stage .pet')?.click()`,
    );
  }
  // 每个主题截一张首页，再截一张自定义主题
  for (const id of [...THEMES.map((t) => t.id), CUSTOM_ID]) {
    settings.theme = id;
    client?.webContents.reload();
    await delay(900);
    await snap(client, path.join(dir, `theme-${id}.png`));
  }
  settings.theme = "midnight";
  page = "home";
  client?.webContents.reload();
  await delay(900);
  // 菜单的三档轮一遍：只有图标、消失，各截一张，再回到图标加文字。
  // 每次切换的帧耗时会打在 FRAMES menu 那一行
  const toggle = `document.querySelector('[data-action="menu-toggle"]')?.click()`;
  await client?.webContents.executeJavaScript(toggle);
  await delay(700);
  await snap(client, path.join(dir, "menu-icons.png"));
  await client?.webContents.executeJavaScript(toggle);
  await delay(700);
  await snap(client, path.join(dir, "menu-hidden.png"));
  await client?.webContents.executeJavaScript(toggle);
  await delay(700);
  // 打开设置，截一张，再关上
  await client?.webContents.executeJavaScript(
    `document.querySelector('[data-action="settings"]')?.click()`,
  );
  await delay(600);
  await snap(client, path.join(dir, "settings.png"));
  await client?.webContents.executeJavaScript(
    `document.querySelector('[data-set-tab="look"]')?.click()`,
  );
  await delay(300);
  await snap(client, path.join(dir, "settings-look.png"));
  await client?.webContents.executeJavaScript(
    `document.querySelector('[data-action="settings-close"]')?.click()`,
  );
  await delay(300);
  await editCheck(dir);
  // 把任务面板拿出来置顶，截一张，再放回去
  const float = floatPanel("tasks");
  await delay(1200);
  if (float) {
    console.log(
      `FLOAT 自查 置顶=${float.isAlwaysOnTop()} 可见=${float.isVisible()}`,
    );
    await snap(float, path.join(dir, "float-tasks.png"));
    float.close();
    await delay(300);
  }
  page = "layout";
  client?.webContents.reload();
  await delay(700);
}

/**
 * 首页编辑的自查：进入编辑，看组件库窗口有没有出来；拿掉一个组件腾出空位，
 * 再走一遍「从组件库拖到首页」「拖到灵动岛」「岛上不收的被拒绝」这三条通路
 * （和真鼠标拖的时候走的是同一组消息，只是位置由这里直接给）。结果打在 EDIT 开头的那几行。
 */
async function editCheck(dir: string): Promise<void> {
  const wc = client?.webContents;
  if (!wc || !client) return;
  const js = <T>(code: string): Promise<T> => wc.executeJavaScript(code);
  const drag = (phase: string, kind: string, x: number, y: number) =>
    js(
      `window.spike.islandDrag({ phase: "${phase}", kind: "${kind}", x: ${Math.round(x)}, y: ${Math.round(y)}, from: "library", overlay: true })`,
    );
  await js(`document.querySelector('[data-action="home-edit"]')?.click()`);
  await delay(1200);
  await snap(client, path.join(dir, "home-edit.png"));
  await snap(libraryWin, path.join(dir, "library.png"));
  console.log(`EDIT 组件库窗口出现=${libraryWin?.isVisible() === true}`);

  // 钉住「等你点头」，切一次 AI 场景，确认它留在原位不动（product.md 第 39 条）
  await js(`document.querySelector('.tile-pin[data-id="approve"]')?.click()`);
  await delay(150);
  const pinBefore = await js<string>(
    `document.querySelector('.tile[data-id="approve"]')?.style.gridColumn + '|' + document.querySelector('.tile[data-id="approve"]')?.style.gridRow`,
  );
  await js(`document.querySelector('[data-action="scene"]')?.click()`);
  await delay(650);
  const pinAfter = await js<string>(
    `document.querySelector('.tile[data-id="approve"]')?.style.gridColumn + '|' + document.querySelector('.tile[data-id="approve"]')?.style.gridRow`,
  );
  console.log(
    `EDIT 钉住的组件换场景不动=${pinBefore === pinAfter ? "通过" : "没通过"}（${pinBefore} → ${pinAfter}）`,
  );
  // 取消钉住并切回默认场景，接着走后面的拿掉与拖放自查
  await js(`document.querySelector('.tile-pin[data-id="approve"]')?.click()`);
  await js(`document.querySelector('[data-action="scene"]')?.click()`);
  await js(`document.querySelector('[data-action="scene"]')?.click()`);
  await delay(700);

  // 拿掉「同事」（6×2），腾出一片空格
  await js(`document.querySelector('.tile-del[data-id="peers"]')?.click()`);
  await delay(300);
  // 「今日额度」是 4×2：放到「同事」原来的位置（第 3 列、第 9 行），鼠标就得在它的正中
  const spot = await js<{ x: number; y: number } | null>(`(() => {
    const grid = document.querySelector('.pane-home .home-grid');
    if (!grid || !document.querySelector('.pane-home .home-slot')) return null;
    const b = grid.getBoundingClientRect();
    const scale = b.width / grid.offsetWidth;
    return {
      x: b.left + (2 * 52 + (4 * 52 - 8) / 2) * scale,
      y: b.top + (8 * 52 + (2 * 52 - 8) / 2) * scale,
    };
  })()`);
  const count = () =>
    js<number>(
      `document.querySelectorAll('.pane-home .tile[data-id^="quota"]').length`,
    );
  if (spot) {
    const origin = client.getContentBounds();
    const before = await count();
    await drag("move", "quota", origin.x + spot.x - 60, origin.y + spot.y - 40);
    await delay(120);
    await drag("move", "quota", origin.x + spot.x, origin.y + spot.y);
    await delay(300);
    await snap(client, path.join(dir, "home-edit-dragging.png"));
    await snap(dragWin, path.join(dir, "ghost.png"));
    await drag("drop", "quota", origin.x + spot.x, origin.y + spot.y);
    await delay(500);
    const after = await count();
    console.log(
      `EDIT 从组件库拖到首页=${after === before + 1 ? "通过" : "没通过"}（${before}→${after}）`,
    );
  } else {
    console.log("EDIT 从组件库拖到首页=没找到空格");
  }
  await snap(client, path.join(dir, "home-edit-after.png"));

  // 拖到灵动岛：岛上多给两行空位，然后在岛的第 4 行第 1 格那里「松手」
  settings.rows = 4;
  applySettings();
  await delay(500);
  const bounds = islandWin?.getBounds();
  if (bounds) {
    const before = layout.length;
    const { rest, panel } = current();
    const x = bounds.x + bounds.width / 2 - panel.width / 2 + GRID.pad + 22;
    const y =
      bounds.y + rest.height + GRID.pad + 3 * (GRID.cell + GRID.gap) + 22;
    await drag("move", "t-moon", x, y);
    await delay(250);
    await snap(islandWin, path.join(dir, "island-edit-dragging.png"));
    // 岛窗口是透明的，截下来透明的地方是白的，白色的虚线看不出来，所以直接数
    const slots = await islandWin?.webContents.executeJavaScript(
      `document.querySelectorAll('#panel .isl-slot').length`,
    );
    const free =
      settings.cols * settings.rows - layout.reduce((n, m) => n + m.w * m.h, 0);
    console.log(
      `EDIT 岛上虚线格子=${slots}（空格 ${free} 个）${slots === free ? " 通过" : " 没通过"}`,
    );
    await drag("drop", "t-moon", x, y);
    await delay(400);
    console.log(
      `EDIT 放到灵动岛=${layout.length === before + 1 ? "通过" : "没通过"}（${before}→${layout.length}）`,
    );
    // 岛上不收的组件（今天的日程）应该被拒绝
    await drag("drop", "today", x + 52, y);
    await delay(300);
    console.log(
      `EDIT 岛上不收的组件被拒绝=${layout.length === before + 1 ? "通过" : "没通过"}`,
    );
    await snap(islandWin, path.join(dir, "island-edit.png"));
  }
  await js(`document.querySelector('[data-action="home-edit"]')?.click()`);
  await delay(500);
  console.log(
    `EDIT 退出编辑后组件库窗口关了=${libraryWin === undefined}，影子层藏了=${dragWin?.isVisible() !== true}`,
  );
}

/** --bench：不截屏，连续开关三次，只看逐帧耗时 */
async function bench(): Promise<void> {
  const primary = screen.getPrimaryDisplay();
  console.log(
    `BENCH 刷新率 ${Math.round(primary.displayFrequency)}Hz 缩放 ${primary.scaleFactor}`,
  );
  await delay(1200);
  for (let i = 0; i < 3; i++) {
    openClient();
    await delay(1600);
    closeClient();
    await delay(1600);
  }
  console.log(`BENCH 结束 state=${state} stage=${stageWin?.isVisible()}`);
}

async function start(): Promise<void> {
  const primary = screen.getPrimaryDisplay();
  display = { bounds: primary.bounds, workArea: primary.workArea };
  restTiers = staticTiers(menuBarHeight(display));

  loadGlass();
  // 原生毛玻璃能用就默认用它，压暗调到比较淡——这是用户要的控制中心那种质感
  if (glass) {
    settings.material = "regular";
    settings.alpha = 0.4;
  }
  // 自测和基准不读不写存盘，免得被上次手动试用留下的状态影响
  scripted =
    argValue("selftest") !== undefined ||
    argValue("shots") !== undefined ||
    process.argv.includes("--bench");
  if (scripted) {
    layout = sampleLayout(settings.cols, settings.rows);
  } else {
    stateFile = path.join(app.getPath("userData"), "test-client-state.json");
    loadState();
  }
  wireIpc();
  islandWin = createIslandWindow();
  stageWin = createStageWindow();
  client = createClient();

  await Promise.all([
    islandWin.loadFile(path.join(STATIC, "island.html")),
    stageWin.loadFile(path.join(STATIC, "stage.html")),
  ]);

  // 舞台先亮一下量出真实位置，随即藏起来
  stageWin.showInactive();
  stageWin.setBounds(display.bounds);
  islandWin.showInactive();
  await delay(300);
  stageBounds = stageWin.getBounds();
  stageWin.hide();
  applySettings();

  const islandY = islandWin.getBounds().y;
  const placed = islandY === display.bounds.y;
  infoLines = [
    `Electron ${process.versions.electron} · macOS ${process.getSystemVersion()}`,
    `主屏 ${display.bounds.width}×${display.bounds.height}，菜单栏高 ${menuBarHeight(display)}`,
    `岛窗口请求 y=${display.bounds.y}，实际 y=${islandY}：${placed ? "压进了菜单栏那一行" : "被系统推到了菜单栏下方"}`,
    glassNote,
  ];

  await client.loadFile(path.join(STATIC, "client.html"));
  console.log(`CLIENT_READY ${infoLines.join(" | ")}`);

  const dir = argValue("selftest");
  if (dir) {
    await delay(400);
    await selftest(path.resolve(dir));
    shutdown();
    return;
  }
  const shotsDir = argValue("shots");
  if (shotsDir) {
    await delay(400);
    await shellShots(path.resolve(shotsDir));
    shutdown();
    return;
  }
  if (process.argv.includes("--bench")) {
    await bench();
    shutdown();
    return;
  }

  // --open：启动后直接把客户端打开，不用先去点灵动岛
  if (process.argv.includes("--open")) setTimeout(openClient, 600);

  idleSeconds = Number(argValue("idle-seconds") ?? DEFAULT_IDLE_SECONDS);
  if (idleSeconds > 0) {
    console.log(`连续 ${idleSeconds} 秒没有操作会自动退出`);
    touch();
  }
}

// Cmd+Q、Dock 菜单的退出都走同一条路
app.on("before-quit", () => shutdown());
// 点 Dock 图标也能打开客户端
app.on("activate", () => {
  if (stageBounds) openClient();
});

app.whenReady().then(() => {
  start().catch((err: unknown) => {
    console.error("CLIENT_FAILED", err);
    app.exit(1);
  });
});
