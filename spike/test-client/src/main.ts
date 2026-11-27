import { execFile } from "node:child_process";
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
  backgroundRegion,
  clampGrid,
  GRID,
  GRID_LIMITS,
  isLight,
  moduleRegions,
  panelSize,
  parseHex,
  type Region,
  samplePlacements,
} from "./grid";
import type {
  ClientModel,
  IslandLayout,
  Material,
  Morph,
  Settings,
} from "./model";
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
};
const MATERIALS: Material[] = ["web", "regular", "clear", "blur"];
/** 原生毛玻璃模块。加载不上（比如没编译）时为空，材质只能用网页那一种 */
let glass: typeof GlassNative | undefined;
let glassNote = "";
/** 岛现在是不是展开着——玻璃块跟着它淡入淡出 */
let islandExpanded = false;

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

/** 岛展开或收起：通知原生层把玻璃块淡入或淡出 */
function setExpanded(expanded: boolean): void {
  islandExpanded = expanded;
  if (!glass || !islandWin || settings.material === "web") return;
  glass.setVisible(islandWin.getNativeWindowHandle(), expanded, 180);
}

function isTierId(value: unknown): value is TierId {
  return TIER_IDS.includes(value as TierId);
}

function current(): { rest: Tier; panel: Size; win: Rect } {
  const rest = findTier(restTiers, settings.restId);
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
    info: infoLines,
  };
}

/** 把当前设置应用到岛窗口 */
function applySettings(): void {
  if (!islandWin) return;
  const { rest, panel, win } = current();
  islandWin.setBounds(win);
  const layout: IslandLayout = {
    rest: rectInWindow(win, rest),
    hover: rectInWindow(win, panel),
    alpha: settings.alpha,
    grid: { ...GRID, cols: settings.cols, rows: settings.rows },
    modules: samplePlacements(settings.cols, settings.rows),
    glass: glass !== undefined && settings.material !== "web",
    background: settings.background,
    lightBackground:
      settings.background !== null && isLight(settings.background),
  };
  islandWin.webContents.send("island:layout", layout);
  if (glass) {
    const handle = islandWin.getNativeWindowHandle();
    if (settings.material === "web") {
      glass.clear(handle);
    } else {
      // 玻璃块垫在和模块一模一样的位置上；背景色块排在最前，垫在玻璃下面
      const regions: Region[] = moduleRegions(
        layout.modules,
        settings.cols,
        layout.hover,
        rest.height,
      );
      const background = settings.background
        ? backgroundRegion(layout.hover, settings.background)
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
    `SETTINGS 静态=${rest.label}(${rest.width}x${rest.height}) 面板=${settings.cols}列x${settings.rows}行(${panel.width}x${panel.height}) 透明度=${Math.round(settings.alpha * 100)}% 材质=${settings.material} 背景=${settings.background ?? "透明"} 岛窗口=${win.width}x${win.height}`,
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
    webPreferences: { preload: PRELOAD, backgroundThrottling: false },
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
    trafficLightPosition: { x: 16, y: 16 },
    webPreferences: { preload: PRELOAD },
  });
  win.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    closeClient();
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
function shutdown(): void {
  quitting = true;
  clearTimeout(watchdog);
  clearTimeout(idleTimer);
  for (const win of [stageWin, islandWin, client]) {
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

function morph(target: Rect): Morph {
  return {
    island: toLocal(islandOnScreen(), stageBounds),
    target: toLocal(target, stageBounds),
    model: model(),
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
  // 等真窗口画出第一帧，再撤掉舞台上的假窗口，避免露底
  await delay(90);
  stageWin.webContents.send("stage:clear");
}

function closeClient(): void {
  if (state !== "open" || !stageWin || !client) return;
  const bounds = client.getBounds();
  lastClientBounds = bounds;
  if (!contains(stageBounds, bounds)) {
    client.hide();
    state = "closed";
    return;
  }
  state = "closing";
  showStage();
  stageWin.webContents.send("stage:prepare-close", morph(bounds));
}

function wireIpc(): void {
  ipcMain.on("island:hover", (_event, inside: boolean) => {
    touch();
    islandWin?.setIgnoreMouseEvents(!inside, { forward: true });
    setExpanded(inside === true);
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
  ipcMain.on("settings:set", (_event, payload: unknown) => {
    touch();
    const patch = (payload ?? {}) as Record<string, unknown>;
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
    applySettings();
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
    applySettings();
    await delay(200);
    islandWin?.webContents.send("island:force-hover", true);
    setExpanded(true);
    await delay(900);
    await shot(name, top);
    islandWin?.webContents.send("island:force-hover", false);
    setExpanded(false);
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
  openClient();
  await delay(1500);
  await shot("client-open", whole);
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
  if (process.argv.includes("--bench")) {
    await bench();
    shutdown();
    return;
  }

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
