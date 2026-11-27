import { execFile } from "node:child_process";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  app,
  BrowserWindow,
  type BrowserWindowConstructorOptions,
  screen,
} from "electron";
import { judge, type Rect, type Verdict } from "./judge";

type Level = "status" | "pop-up-menu" | "screen-saver";

interface Config {
  name: string;
  options: BrowserWindowConstructorOptions;
  level: Level;
}

interface Attempt {
  config: string;
  requested: Rect;
  afterShow: Rect;
  afterSetBounds: Rect;
  verdict: Verdict;
  screenshot?: string;
}

const CONFIGS: Config[] = [
  { name: "基础（无边框+透明+置顶）", options: {}, level: "screen-saver" },
  {
    name: "加 enableLargerThanScreen",
    options: { enableLargerThanScreen: true },
    level: "screen-saver",
  },
  { name: "加 type=panel", options: { type: "panel" }, level: "screen-saver" },
  {
    name: "两者都加",
    options: { enableLargerThanScreen: true, type: "panel" },
    level: "screen-saver",
  },
];

const PILL = path.join(__dirname, "..", "static", "pill.html");

/** --shot=<目录>：每次尝试截一张屏幕顶部的图，用来确认窗口确实画在菜单栏之上 */
function shotDir(): string | undefined {
  const arg = process.argv.find((a) => a.startsWith("--shot="));
  return arg ? path.resolve(arg.slice("--shot=".length)) : undefined;
}

function capture(file: string, region: Rect): Promise<boolean> {
  const r = `${region.x},${region.y},${region.width},${region.height}`;
  return new Promise((resolve) => {
    execFile("screencapture", ["-x", "-R", r, file], (err) => resolve(!err));
  });
}

async function attempt(
  cfg: Config,
  requested: Rect,
  menuBarBottom: number,
  index: number,
): Promise<Attempt> {
  const win = new BrowserWindow({
    ...requested,
    frame: false,
    transparent: true,
    hasShadow: false,
    show: false,
    focusable: false,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    ...cfg.options,
  });
  win.setAlwaysOnTop(true, cfg.level);
  await win.loadFile(PILL);
  win.showInactive();
  await delay(350);
  const afterShow = win.getBounds();
  win.setBounds(requested);
  await delay(250);
  const afterSetBounds = win.getBounds();

  let screenshot: string | undefined;
  const dir = shotDir();
  if (dir) {
    const file = path.join(dir, `attempt-${index + 1}.png`);
    const strip = {
      x: requested.x - 200,
      y: requested.y,
      width: requested.width + 400,
      height: menuBarBottom - requested.y + 60,
    };
    if (await capture(file, strip)) screenshot = file;
  }

  win.destroy();
  return {
    config: cfg.name,
    requested,
    afterShow,
    afterSetBounds,
    verdict: judge(requested, afterSetBounds, menuBarBottom),
    screenshot,
  };
}

async function run(): Promise<void> {
  const display = screen.getPrimaryDisplay();
  const { bounds, workArea } = display;
  const menuBarBottom = workArea.y;
  const menuBarHeight = Math.max(menuBarBottom - bounds.y, 24);
  const width = 220;
  const pill: Rect = {
    x: bounds.x + Math.round((bounds.width - width) / 2),
    y: bounds.y,
    width,
    height: menuBarHeight,
  };

  const attempts: Attempt[] = [];
  for (const [i, cfg] of CONFIGS.entries()) {
    attempts.push(await attempt(cfg, pill, menuBarBottom, i));
  }

  // 整屏覆盖层：形变动画要在一层盖住整块屏幕的透明窗口里画
  const best = CONFIGS.at(-1);
  if (best) {
    attempts.push(
      await attempt(
        { ...best, name: `整屏覆盖层（${best.name}）` },
        { ...bounds },
        menuBarBottom,
        CONFIGS.length,
      ),
    );
  }

  console.log(
    `PROBE_RESULT ${JSON.stringify({
      electron: process.versions.electron,
      os: process.getSystemVersion(),
      display: { bounds, workArea, scaleFactor: display.scaleFactor },
      attempts,
    })}`,
  );
  for (const a of attempts) {
    console.log(
      `${a.verdict.padEnd(8)} 请求 y=${a.requested.y} h=${a.requested.height} → 显示后 y=${a.afterShow.y} h=${a.afterShow.height}，再定位后 y=${a.afterSetBounds.y} h=${a.afterSetBounds.height}  ${a.config}`,
    );
  }
}

// 每次尝试都会关掉自己的窗口；不拦住的话，Electron 在最后一个窗口关闭时会自动退出
app.on("window-all-closed", () => {});

app.whenReady().then(async () => {
  try {
    await run();
  } catch (err) {
    console.error("PROBE_FAILED", err);
    process.exitCode = 1;
  } finally {
    app.quit();
  }
});
