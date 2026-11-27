import { execFile } from "node:child_process";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { app, BrowserWindow, ipcMain, screen } from "electron";
import {
  clientRect,
  contains,
  type DisplayInfo,
  islandRect,
  islandWindowRect,
  type Rect,
  toLocal,
} from "./geometry";

/**
 * 三个窗口：
 * - 岛窗口：常驻，很小，只盖住屏幕顶部正中的一小块。它是唯一会接收点击的覆盖窗口。
 * - 舞台窗口：盖满主屏，形变动画画在里面。**永远点击穿透**，只在动画期间显示。
 * - 客户端窗口：普通窗口。
 *
 * 第一版只有一层盖满整屏、会切换「接收点击 / 穿透」的窗口。它卡在接收点击的状态时，
 * 整个桌面的点击都被吞掉（2026-11-27 实测把用户桌面卡死）。所以整屏的那一层绝不能接收点击。
 */

type State = "closed" | "opening" | "open" | "closing";

const STATIC = path.join(__dirname, "..", "static");
const PRELOAD = path.join(__dirname, "preload.js");
/** 舞台窗口最多显示这么久，超时强制收起——动画卡住也不会一直盖在屏幕上 */
const STAGE_WATCHDOG_MS = 2500;
/** 手动试用时的自动退出时间，防止测试程序被忘在后台 */
const DEFAULT_MAX_SECONDS = 180;

let islandWin: BrowserWindow | undefined;
let stageWin: BrowserWindow | undefined;
let client: BrowserWindow | undefined;
let state: State = "closed";
let quitting = false;
let display: DisplayInfo;
let stageBounds: Rect;
let islandOnScreen: Rect;
let pendingTarget: Rect | undefined;
let lastClientBounds: Rect | undefined;
let infoLines: string[] = [];
let watchdog: NodeJS.Timeout | undefined;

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
  const win = new BrowserWindow(overlayOptions(islandWindowRect(display)));
  raise(win);
  // 岛以外的透明区域点击穿透；鼠标进入岛时由渲染层通知关闭穿透。
  // 这个窗口只有巴掌大，就算穿透状态出错，也只影响屏幕顶部正中这一小块。
  win.setIgnoreMouseEvents(true, { forward: true });
  return win;
}

function createStageWindow(): BrowserWindow {
  const win = new BrowserWindow(overlayOptions(display.bounds));
  raise(win);
  // 永远穿透，全程不再改动
  win.setIgnoreMouseEvents(true);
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
  return win;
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

function openClient(): void {
  if (state !== "closed" || !stageWin || !client) return;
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
  stageWin.webContents.send("stage:open", {
    island: toLocal(islandOnScreen, stageBounds),
    target: toLocal(target, stageBounds),
  });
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
  stageWin.webContents.send("stage:prepare-close", {
    island: toLocal(islandOnScreen, stageBounds),
    target: toLocal(bounds, stageBounds),
  });
}

function wireIpc(): void {
  ipcMain.on("island:hover", (_event, inside: boolean) => {
    islandWin?.setIgnoreMouseEvents(!inside, { forward: true });
  });
  ipcMain.on("island:toggle", () => {
    if (state === "closed") openClient();
    else if (state === "open") closeClient();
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
  ipcMain.on("morph:stats", (_event, stats: unknown) => {
    console.log(`FRAMES ${JSON.stringify(stats)}`);
  });
  ipcMain.on("app:quit", () => {
    quitting = true;
    app.quit();
  });
  ipcMain.handle("info:get", () => infoLines);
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

/** --selftest=<目录>：自动开窗、关窗，并在关键时刻截屏，用来不靠肉眼确认画面 */
async function selftest(dir: string): Promise<void> {
  const target = clientRect(display);
  const region: Rect = {
    x: target.x - 60,
    y: display.bounds.y,
    width: target.width + 120,
    height: target.y + target.height + 60 - display.bounds.y,
  };
  const shot = (name: string) => capture(path.join(dir, `${name}.png`), region);
  // 截屏本身要一百多毫秒，所以按时间点发出去、不等它返回，最后一起收
  const pending: Promise<void>[] = [];
  const at = (ms: number, name: string) =>
    delay(ms).then(() => {
      pending.push(shot(name));
    });

  await delay(900);
  await shot("1-island");

  openClient();
  await Promise.all([
    at(200, "2-opening"),
    at(520, "3-fake-window"),
    at(1500, "4-real-window"),
  ]);
  console.log(
    `SELFTEST open state=${state} client=${client?.isVisible()} stage=${stageWin?.isVisible()}`,
  );

  closeClient();
  await Promise.all([
    at(60, "5-close-start"),
    at(260, "6-closing"),
    at(1400, "7-closed"),
  ]);
  await Promise.all(pending);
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
  islandWin.setBounds(islandWindowRect(display));
  await delay(300);
  stageBounds = stageWin.getBounds();
  stageWin.hide();
  const islandWinBounds = islandWin.getBounds();
  // 岛在屏幕上的位置以岛窗口的实际位置为准（它可能被系统推到菜单栏下方）
  islandOnScreen = { ...islandRect(display), y: islandWinBounds.y };

  const placed = islandWinBounds.y === display.bounds.y;
  infoLines = [
    `Electron ${process.versions.electron} · macOS ${process.getSystemVersion()}`,
    `主屏 ${display.bounds.width}×${display.bounds.height}，菜单栏高 ${display.workArea.y - display.bounds.y}`,
    `岛窗口请求 y=${display.bounds.y}，实际 y=${islandWinBounds.y}：${placed ? "压进了菜单栏那一行" : "被系统推到了菜单栏下方"}`,
    "岛、形变动画、这个窗口全部是网页技术，没有原生代码",
  ];

  await client.loadFile(path.join(STATIC, "client.html"));
  islandWin.webContents.send(
    "island:layout",
    toLocal(islandOnScreen, islandWinBounds),
  );
  stageWin.webContents.send("stage:layout", infoLines);
  console.log(`MORPH_READY ${infoLines.join(" | ")}`);

  const dir = argValue("selftest");
  if (dir) {
    await selftest(path.resolve(dir));
    quitting = true;
    app.quit();
    return;
  }
  if (process.argv.includes("--bench")) {
    await bench();
    quitting = true;
    app.quit();
    return;
  }

  const maxSeconds = Number(argValue("max-seconds") ?? DEFAULT_MAX_SECONDS);
  if (maxSeconds > 0) {
    console.log(`测试程序会在 ${maxSeconds} 秒后自动退出`);
    setTimeout(() => {
      quitting = true;
      app.quit();
    }, maxSeconds * 1000);
  }
}

app.on("before-quit", () => {
  quitting = true;
});

app.whenReady().then(() => {
  start().catch((err: unknown) => {
    console.error("MORPH_FAILED", err);
    app.exit(1);
  });
});
