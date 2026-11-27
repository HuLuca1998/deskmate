import { execFile } from "node:child_process";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { app, BrowserWindow, ipcMain, screen } from "electron";
import {
  clientRect,
  contains,
  type DisplayInfo,
  islandRect,
  type Rect,
  shiftInto,
  toLocal,
} from "./geometry";

type State = "closed" | "opening" | "open" | "closing";

const STATIC = path.join(__dirname, "..", "static");
const PRELOAD = path.join(__dirname, "preload.js");

let overlay: BrowserWindow | undefined;
let client: BrowserWindow | undefined;
let state: State = "closed";
let quitting = false;
let display: DisplayInfo;
let overlayBounds: Rect;
let pendingTarget: Rect | undefined;
let lastClientBounds: Rect | undefined;
let infoLines: string[] = [];

/**
 * 覆盖层：盖住整块主屏的透明窗口，岛和形变动画都画在里面。
 * enableLargerThanScreen 是 island-placement 包测出来的关键选项——
 * 没有它，macOS 会把窗口推到菜单栏下方。
 */
function createOverlay(): BrowserWindow {
  const win = new BrowserWindow({
    ...display.bounds,
    frame: false,
    transparent: true,
    hasShadow: false,
    show: false,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    roundedCorners: false,
    enableLargerThanScreen: true,
    type: "panel",
    webPreferences: { preload: PRELOAD },
  });
  win.setAlwaysOnTop(true, "screen-saver");
  win.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  });
  // 透明区域的点击穿透到下面的应用；鼠标进入岛时由渲染层通知关闭穿透
  win.setIgnoreMouseEvents(true, { forward: true });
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

function openClient(): void {
  if (state !== "closed" || !overlay || !client) return;
  const target = lastClientBounds ?? clientRect(display);
  if (!contains(overlayBounds, target)) {
    // 窗口上次被拖到了别的屏幕：覆盖层画不到那里，直接显示
    client.setBounds(target);
    client.show();
    state = "open";
    return;
  }
  state = "opening";
  pendingTarget = target;
  overlay.webContents.send("morph:open", toLocal(target, overlayBounds));
}

async function finishOpen(): Promise<void> {
  if (state !== "opening" || !overlay || !client || !pendingTarget) return;
  client.setBounds(pendingTarget);
  client.show();
  // 等真窗口画出第一帧，再撤掉覆盖层里的假窗口，避免露底
  await delay(90);
  overlay.webContents.send("morph:reset");
  state = "open";
}

function closeClient(): void {
  if (state !== "open" || !overlay || !client) return;
  const bounds = client.getBounds();
  lastClientBounds = bounds;
  if (!contains(overlayBounds, bounds)) {
    client.hide();
    state = "closed";
    return;
  }
  state = "closing";
  overlay.webContents.send(
    "morph:prepare-close",
    toLocal(bounds, overlayBounds),
  );
}

function wireIpc(): void {
  ipcMain.on("island:hover", (_event, inside: boolean) => {
    overlay?.setIgnoreMouseEvents(!inside, { forward: true });
  });
  ipcMain.on("island:toggle", () => {
    if (state === "closed") openClient();
    else if (state === "open") closeClient();
  });
  ipcMain.on("morph:opened", () => {
    void finishOpen();
  });
  ipcMain.on("morph:close-ready", () => {
    if (state === "closing") client?.hide();
  });
  ipcMain.on("morph:closed", () => {
    if (state === "closing") state = "closed";
  });
  ipcMain.on("app:quit", () => {
    quitting = true;
    app.quit();
  });
  ipcMain.on("morph:stats", (_event, stats: unknown) => {
    console.log(`FRAMES ${JSON.stringify(stats)}`);
  });
  ipcMain.handle("info:get", () => infoLines);
}

async function start(): Promise<void> {
  const primary = screen.getPrimaryDisplay();
  display = { bounds: primary.bounds, workArea: primary.workArea };

  wireIpc();
  overlay = createOverlay();
  client = createClient();

  await overlay.loadFile(path.join(STATIC, "overlay.html"));
  overlay.showInactive();
  overlay.setBounds(display.bounds);
  await delay(300);
  overlayBounds = overlay.getBounds();

  const placed = overlayBounds.y === display.bounds.y;
  const island = toLocal(
    shiftInto(islandRect(display), overlayBounds),
    overlayBounds,
  );
  infoLines = [
    `Electron ${process.versions.electron} · macOS ${process.getSystemVersion()}`,
    `主屏 ${display.bounds.width}×${display.bounds.height}，菜单栏高 ${display.workArea.y - display.bounds.y}`,
    `覆盖层请求 y=${display.bounds.y}，实际 y=${overlayBounds.y}：${placed ? "压进了菜单栏那一行" : "被系统推到了菜单栏下方"}`,
    "岛、形变动画、这个窗口全部是网页技术，没有原生代码",
  ];

  await client.loadFile(path.join(STATIC, "client.html"));
  overlay.webContents.send("layout", { island, info: infoLines });
  console.log(`MORPH_READY ${infoLines.join(" | ")}`);

  const dir = selftestDir();
  if (dir) await selftest(dir);
  if (process.argv.includes("--bench")) await bench();
}

/** --selftest=<目录>：自动开窗、关窗，并在关键时刻截屏，用来不靠肉眼确认衔接 */
function selftestDir(): string | undefined {
  const arg = process.argv.find((a) => a.startsWith("--selftest="));
  return arg ? path.resolve(arg.slice("--selftest=".length)) : undefined;
}

function capture(file: string, region: Rect): Promise<void> {
  const r = `${region.x},${region.y},${region.width},${region.height}`;
  return new Promise((resolve) => {
    execFile("screencapture", ["-x", "-R", r, file], () => resolve());
  });
}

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
  console.log(`SELFTEST open state=${state} visible=${client?.isVisible()}`);

  closeClient();
  await Promise.all([
    at(60, "5-close-start"),
    at(260, "6-closing"),
    at(1400, "7-closed"),
  ]);
  await Promise.all(pending);
  console.log(`SELFTEST closed state=${state} visible=${client?.isVisible()}`);
  quitting = true;
  app.quit();
}

/** --bench：不截屏，连续开关三次，只看逐帧耗时 */
async function bench(): Promise<void> {
  console.log(
    `BENCH 刷新率 ${screen.getPrimaryDisplay().displayFrequency}Hz 缩放 ${screen.getPrimaryDisplay().scaleFactor}`,
  );
  await delay(1200);
  for (let i = 0; i < 3; i++) {
    openClient();
    await delay(1600);
    closeClient();
    await delay(1600);
  }
  quitting = true;
  app.quit();
}

app.on("before-quit", () => {
  quitting = true;
});
app.on("activate", () => openClient());

app.whenReady().then(() => {
  start().catch((err: unknown) => {
    console.error("MORPH_FAILED", err);
    app.exit(1);
  });
});
