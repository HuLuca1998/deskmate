#!/usr/bin/env node
/**
 * 无头自查（docs/rules/09-testing.md §8，adr-024 §4）：不起 Electron、桌面上什么都不出现。
 * 每种尺寸起一个测试态的服务（server/src/serve.ts --test：真装配、临时目录、随机端口、假 agent），无头 Chromium 打开界面，
 * 走一遍会话工作台与桌面多档尺寸适配（分界色差、10px 拉伸区、双击复位、盖层开收、
 * 浏览器去红绿灯留白、深浅双主题截图与动效量帧）。
 *
 *   node scripts/web-check.mjs [--out=<截图目录>] [--size=wide|mid|client] [--themes]
 *   DESKMATE_CHROMIUM=<浏览器可执行文件>：不用 Playwright 自带的浏览器（没装时），用机器上已有的
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkAskVisible } from "./web-check-ask-visible.mjs";
import { checkAttachments } from "./web-check-attach.mjs";
import { checkControlsAndSettings, checkEditInterruptible, checkHomeLayout } from "./web-check-controls.mjs";
import { checkDismiss } from "./web-check-dismiss.mjs";
import { checkDispatch } from "./web-check-dispatch.mjs";
import { checkCompact } from "./web-check-compact.mjs";
import { checkJobs } from "./web-check-jobs.mjs";
import { checkFolderPicker } from "./web-check-folder-picker.mjs";
import { watchHealth } from "./web-check-health.mjs";
import { checkIsland } from "./web-check-island.mjs";
import { checkLoadFailed } from "./web-check-load-failed.mjs";
import { checkMemoViews } from "./web-check-memo.mjs";
import { checkMissingFolder } from "./web-check-missing.mjs";
import { checkProjects } from "./web-check-projects.mjs";
import { checkQueue } from "./web-check-queue.mjs";
import { checkReducedMotion } from "./web-check-reduced.mjs";
import { checkSteer } from "./web-check-steer.mjs";
import { checkTabMenu } from "./web-check-tabs.mjs";
import { runThemePatrol } from "./web-check-themes.mjs";
import { checkUpdatePlan } from "./web-check-update.mjs";
import { toggleView } from "./web-check-views.mjs";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const hasFlag = (name) => process.argv.includes(`--${name}`);
const out = path.resolve(arg("out") ?? path.join(root, "tmp", "web-shots"));

/**
 * 桌面多档尺寸：电脑浏览器宽屏、小窗口，外加一档按客户端外壳画的。
 * roomy：左右下三个视图都停得下的档，走「停靠」那套步骤；不是的走「盖层」那套
 */
const SIZES = [
  { id: "wide", name: "宽 1280×800", width: 1280, height: 800, roomy: true },
  { id: "mid", name: "中 820×600", width: 820, height: 600 },
  // 客户端默认的窗口大小，界面按客户端外壳来画（?shell=desktop）：不起真客户端也看得到客户端那条分支
  { id: "client", name: "客户端 1240×800", width: 1240, height: 800, shell: "desktop", roomy: true },
].filter((s) => !arg("size") || s.id === arg("size"));

async function loadPlaywright() {
  const found = [
    process.env.PLAYWRIGHT_MODULE,
    path.join(path.dirname(process.execPath), "..", "lib", "node_modules", "playwright", "index.mjs"),
  ].find((p) => p && fs.existsSync(p));
  if (!found) {
    console.error("找不到 Playwright：npm i -g playwright && npx playwright install chromium，或设 PLAYWRIGHT_MODULE");
    process.exit(2);
  }
  const pw = await import(pathToFileURL(found).href);
  // Playwright 自带的浏览器没装（装要下载）时，指一个机器上已有的 Chromium / Chrome for Testing 也能跑
  const executablePath = process.env.DESKMATE_CHROMIUM;
  if (!executablePath) return pw;
  return { chromium: { launch: (opts = {}) => pw.chromium.launch({ ...opts, executablePath }) } };
}

/** 起一个无头服务，等它打出 READY <地址>；可选追加环境变量（如 DESKMATE_SEED） */
function startServer(extraEnv = {}) {
  const child = spawn(process.execPath, [path.join(root, "server/src/serve.ts"), "--test"], {
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, ...extraEnv },
  });
  const url = new Promise((resolve, reject) => {
    let text = "";
    child.stdout.on("data", (chunk) => {
      text += chunk;
      const ready = /READY (\S+)/.exec(text);
      if (ready) resolve(ready[1]);
    });
    child.on("exit", (code) => reject(new Error(`无头服务退出了（${code}）`)));
  });
  return { url, stop: () => child.kill("SIGTERM") };
}

/** 工作台里每一组：里面是谁、在哪 */
const readGroups = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("[data-workbench] .dv-groupview")].map((group) => {
      const r = group.getBoundingClientRect();
      return {
        id: group.querySelector("[data-workbench-view]")?.getAttribute("data-workbench-view") ?? "chat",
        tabs: group.querySelectorAll(".dv-tab").length,
        left: Math.round(r.left),
        top: Math.round(r.top),
        width: Math.round(r.width),
        height: Math.round(r.height),
      };
    }),
  );

/** 读取对话与工具视图的底色与分隔缝颜色，检查视觉分界 */
const readSeparation = (page) =>
  page.evaluate(() => {
    const wb = document.querySelector("[data-workbench]");
    const chatEl = document.querySelector("[data-workbench-chat]");
    const viewEl = document.querySelector("[data-workbench-view]");
    if (!wb || !chatEl || !viewEl) return null;
    const wbBg = getComputedStyle(wb).backgroundColor;
    const chatBg = getComputedStyle(chatEl).backgroundColor;
    const viewBg = getComputedStyle(viewEl).backgroundColor;
    return { wbBg, chatBg, viewBg, distinct: chatBg !== viewBg && wbBg !== chatBg };
  });

/** 在浏览器里用 rAF 量一段动画的帧耗时（不与截图同时进行） */
const measureFrames = (page, ms = 320) =>
  page.evaluate(
    (duration) =>
      new Promise((resolve) => {
        const gaps = [];
        let last = performance.now();
        const start = last;
        const step = (now) => {
          gaps.push(now - last);
          last = now;
          if (now - start < duration) requestAnimationFrame(step);
          else {
            const sorted = [...gaps].sort((a, b) => a - b);
            const median = sorted[Math.floor(sorted.length / 2)] ?? 16.7;
            const max = sorted.at(-1) ?? 0;
            const slow = gaps.filter((g) => g > Math.max(median * 1.5, 25)).length;
            resolve({
              frames: gaps.length,
              medianMs: Number(median.toFixed(1)),
              maxMs: Number(max.toFixed(1)),
              slowFrames: slow,
            });
          }
        };
        requestAnimationFrame(step);
      }),
    ms,
  );

async function checkDesktopOrMid(page, size, step, shot, settle) {
  const tap = (loc) => loc.click();
  const asClient = size.shell === "desktop";
  // H-21: 浏览器里不留 86px 红绿灯空白；按客户端外壳画时要留着
  const topBtnBox = await page.locator("[data-topbar-buttons]").boundingBox();
  const left = topBtnBox ? `left=${Math.round(topBtnBox.x)}px` : "无";
  if (asClient) step("客户端外壳给红绿灯留位", Boolean(topBtnBox) && topBtnBox.x >= 86, left);
  else step("浏览器不留红绿灯 86px 空白", Boolean(topBtnBox) && topBtnBox.x < 24, left);

  // H-22: 浏览器里不出现固定到桌面按钮；按客户端外壳画时要有
  const pinButtons = await page.locator('[aria-label="固定到桌面"], [title="固定到桌面"]').count();
  if (asClient) step("客户端外壳有客户端专属入口（固定到桌面）", pinButtons > 0, `${pinButtons} 个`);
  else step("浏览器隐藏客户端专属入口（固定到桌面）", pinButtons === 0, `${pinButtons} 个`);

  await tap(page.locator("text=新对话").first());
  await page.locator("[data-chat-panel]").waitFor({ timeout: 8000 });
  await settle();
  let groups = await readGroups(page);
  step("默认只显示对话", groups.length === 1 && groups[0].id === "chat", groups.map((g) => g.id).join("、"));
  await shot("1-chat");

  // 视图的开关（product.md 第 145 条 2026-12-16，参照 Claude 客户端）：顶栏只有一个工作台开关；
  // 开着视图时从标题栏的「+」勾上 / 勾掉，什么都没开时点开关摆出启动清单、从清单里点
  const wbToggle = page.locator("[data-workbench-toggle]:visible");
  const toggle = async (label) => {
    await toggleView(page, { label }, { tap, settle });
    return (groups = await readGroups(page));
  };
  const find = (id) => groups.find((g) => g.id === id);
  const chat = () => find("chat");
  const inView = () => groups.every((g) => g.left >= 0 && g.left + g.width <= size.width + 1);

  if ((await wbToggle.count()) !== 1) {
    step("顶栏只有一个工作台开关", false, `${await wbToggle.count()} 个`);
    return;
  }

  // 开文件视图并量帧
  const openFramesPromise = measureFrames(page, 300);
  await toggle("文件");
  const openFrames = await openFramesPromise;
  const tree = find("bench/tree");
  step("文件开在对话左边", Boolean(tree) && tree.left + tree.width <= chat().left + 2, JSON.stringify(tree));
  // 插件 2.0 整条线：视图页面在 sandbox iframe 里 → 父页面转 → 服务 → 插件进程 → 回来（adr-030 补记）
  const pong = await page
    .frameLocator('[data-workbench-view="bench/tree"] iframe')
    .locator('#out[data-state="ready"]')
    .textContent({ timeout: 10_000 })
    .catch((err) => `没回：${String(err).split("\n")[0]}`);
  step("插件视图调到自己的后台（页面 → 父页面 → 插件进程 → 回来）", pong === "bench · hi", pong ?? "");
  // 插件接口 2.2.0：页面知道自己是不是开在客户端里（访达、默认应用这些只客户端给，product.md 第 117 条）
  const frameShell = await page
    .frameLocator('[data-workbench-view="bench/tree"] iframe')
    .locator("html")
    .getAttribute("data-shell", { timeout: 5_000 })
    .catch(() => null);
  step(
    "插件页面知道自己开在哪：客户端外壳是 client，浏览器是 web",
    frameShell === (asClient ? "client" : "web"),
    `${frameShell}（期望 ${asClient ? "client" : "web"}）`,
  );
  // iframe 元素和页面的 color-scheme 对不上时 Chromium 铺白底（深色下一整块白）：元素要固定 light
  const frameScheme = await page
    .locator('[data-workbench-view="bench/tree"] iframe')
    .evaluate((n) => getComputedStyle(n).colorScheme)
    .catch(() => "无");
  step("插件 iframe 的 color-scheme 固定 light（不铺白底）", frameScheme === "light", frameScheme);
  step("视图打开动效量帧", openFrames.frames > 0, `${openFrames.frames} 帧，中位 ${openFrames.medianMs}ms，最大 ${openFrames.maxMs}ms，慢帧 ${openFrames.slowFrames}`);

  // A-1: 深色分界看得见（工具底色 !== 对话底色，分隔缝颜色 !== 对话底色）
  const sepDark = await readSeparation(page);
  step("分界看得见（深色）", Boolean(sepDark?.distinct), JSON.stringify(sepDark));

  // A-3: 单视图是标题、页签内叉隐藏、右侧露出唯一关闭叉
  const singleHeader = await page.evaluate(() => {
    const group = document.querySelector("[data-workbench] .dv-groupview:not([data-wb-chat])");
    if (!group) return null;
    const tabClose = group.querySelector(".dm-wb-tab-close");
    const groupClose = group.querySelector(".dm-wb-group-close");
    return {
      tabCloseHidden: tabClose ? getComputedStyle(tabClose).display === "none" : false,
      groupCloseShown: Boolean(groupClose && groupClose.getBoundingClientRect().width >= 20),
    };
  });
  step("单视图呈标题态且只露最右端一处关闭按钮", Boolean(singleHeader?.tabCloseHidden && singleHeader?.groupCloseShown), JSON.stringify(singleHeader));

  // B-4: 拉伸命中区 >= 10px，光标 col-resize
  const sashInfo = await page.evaluate(() => {
    const sash = document.querySelector("[data-workbench] .dv-split-view-container.dv-horizontal > .dv-sash-container > .dv-sash");
    if (!sash) return null;
    const r = sash.getBoundingClientRect();
    return { width: Math.round(r.width), cursor: getComputedStyle(sash).cursor, x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  step("拉伸分隔缝命中区 >= 10px 且光标为 col-resize", Boolean(sashInfo) && sashInfo.width >= 10 && sashInfo.cursor === "col-resize", JSON.stringify(sashInfo));

  // B-5: 拖宽后双击分隔缝复位回默认大小 240
  if (sashInfo && size.roomy) {
    await page.mouse.move(sashInfo.x, sashInfo.y);
    await page.mouse.down();
    await page.mouse.move(sashInfo.x + 80, sashInfo.y, { steps: 8 });
    await page.mouse.up();
    await settle();
    const widened = (await readGroups(page)).find((g) => g.id === "bench/tree");
    const movedSash = await page.evaluate(() => {
      const sash = document.querySelector("[data-workbench] .dv-split-view-container.dv-horizontal > .dv-sash-container > .dv-sash");
      if (!sash) return null;
      const r = sash.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    if (movedSash) await page.mouse.dblclick(movedSash.x, movedSash.y);
    await settle();
    const resetTree = (await readGroups(page)).find((g) => g.id === "bench/tree");
    step(
      "双击分隔缝复位默认大小",
      Boolean(widened && resetTree) && widened.width >= 290 && Math.abs(resetTree.width - 240) <= 6,
      `${tree.width} → 拖至 ${widened?.width} → 双击复位 ${resetTree?.width}`,
    );
  }

  // E-13: 浏览器里插件视图照常加载（插件 2.0 页面走本机服务，不再是只有客户端认的协议）
  const webState = await page.locator('[data-workbench-view="bench/tree"]').getAttribute("data-workbench-state");
  step("浏览器里插件视图加载好了", webState === "ready", `state=${webState}`);

  // 预览视图：宽档停靠在右边；中档对话让不出地方时改用盖层滑入（F-14）
  const overlayFramesPromise = size.id === "mid" ? measureFrames(page, 320) : null;
  await toggle("预览");
  const overlayFrames = overlayFramesPromise ? await overlayFramesPromise : null;
  const previewDocked = find("bench/preview");
  const previewOverlay = page.locator('[data-workbench-overlay="bench/preview"]');
  const hasOverlay = (await previewOverlay.count()) === 1;

  if (size.roomy) {
    step("预览开在对话右边", Boolean(previewDocked) && previewDocked.left >= chat().left + chat().width - 2, JSON.stringify(previewDocked));
  } else {
    const dockAttr = await previewOverlay.getAttribute("data-overlay-dock");
    step("中档空间不足时预览作为盖层从右边滑入", hasOverlay && dockAttr === "right", `overlay=${hasOverlay} dock=${dockAttr}`);
    if (overlayFrames) {
      step("盖层滑入动效量帧", overlayFrames.frames > 0, `${overlayFrames.frames} 帧，中位 ${overlayFrames.medianMs}ms，最大 ${overlayFrames.maxMs}ms，慢帧 ${overlayFrames.slowFrames}`);
    }
    await shot("2-overlay");
    // 浅色盖层截图
    await page.emulateMedia({ colorScheme: "light" });
    await settle();
    const sepLightMid = await readSeparation(page);
    step("分界看得见（浅色）", Boolean(sepLightMid?.distinct), JSON.stringify(sepLightMid));
    await shot("light-overlay");
    await page.emulateMedia({ colorScheme: "dark" });
    await settle();

    // 点遮罩收回
    await tap(page.locator("[data-workbench-scrim]"));
    await settle();
    step("点遮罩收回盖层", (await page.locator("[data-workbench-overlay]").count()) === 0);

    // 再开一次并按 Esc 收回
    await toggle("预览");
    const reopened = (await page.locator('[data-workbench-overlay="bench/preview"]').count()) === 1;
    await page.keyboard.press("Escape");
    await settle();
    step("按 Esc 收回盖层", reopened && (await page.locator("[data-workbench-overlay]").count()) === 0);
  }

  await toggle("Git");
  const git = find("bench/git");
  step("Git 开在下面", Boolean(git) && git.top >= chat().top + chat().height - 2, JSON.stringify(git));
  step("对话不被挤到保底以下", chat().width >= 380 && chat().height >= 220, `${chat().width}×${chat().height}`);
  step("各块都在窗口里", inView(), groups.map((g) => `${g.id}@${g.left}+${g.width}`).join(" "));
  await shot("2-views");

  // 宽档补浅色视图截图 + 浅色分界检查
  if (size.roomy) {
    await page.emulateMedia({ colorScheme: "light" });
    await settle();
    const sepLight = await readSeparation(page);
    step("分界看得见（浅色）", Boolean(sepLight?.distinct), JSON.stringify(sepLight));
    await shot("light-views");
    await page.emulateMedia({ colorScheme: "dark" });
    await settle();
  }

  // 再点一下关掉 & 重开回原处
  await toggle("文件");
  step("再点一下关掉", !find("bench/tree"));
  await toggle("文件");
  const again = find("bench/tree");
  step("重开回原处", Boolean(again) && Math.abs(again.left - tree.left) <= 3 && Math.abs(again.width - 240) <= 6, `${tree.left}+240 → ${again?.left}+${again?.width}`);

  // 刷新后停靠版面还在
  const before = groups.map((g) => g.id).sort().join("、");
  await page.waitForTimeout(600);
  await page.reload();
  await page.locator("[data-chat-panel]").waitFor({ timeout: 8000 }).catch(() => {});
  await settle();
  groups = await readGroups(page);
  // 重启后和上次关闭时一样（product.md 第 127 条）：上次停在对话上，刷新后不该被首页抢走
  step("刷新后还停在上次的对话上", groups.length > 0, `停靠视图 ${groups.length} 个`);
  if (groups.length === 0) {
    await tap(page.locator("text=新对话").first());
    await settle();
    groups = await readGroups(page);
  }
  step("刷新后版面还在", groups.map((g) => g.id).sort().join("、") === before, `${before} → ${groups.map((g) => g.id).sort().join("、")}`);

  // D-10: 顶栏工作台按钮直接弹出全部视图下拉，快捷键在浏览器用 ⌥ 不抢 ⌘
  await tap(wbToggle.first());
  await settle();
  const menuText = await page.locator('[data-slot="dropdown-menu-content"]').innerText();
  if (size.shell === "desktop")
    step("客户端外壳下拉快捷键用 ⌘", menuText.includes("⌘"), menuText.replace(/\s+/g, " "));
  else step("浏览器下拉快捷键用 ⌥ 不抢 ⌘", menuText.includes("⌥") && !menuText.includes("⌘"), menuText.replace(/\s+/g, " "));
  await shot("3-menu");
  await page.keyboard.press("Escape");
}

async function checkSize(chromium, size) {
  const server = startServer();
  const browser = await chromium.launch({ headless: true });
  const lines = [];
  let failed = 0;
  const step = (what, ok, actual) => {
    if (!ok) failed++;
    lines.push(`WEB ${size.name} ${what}=${ok ? "通过" : "没过"}${actual === undefined ? "" : `（${actual}）`}`);
  };
  try {
    const context = await browser.newContext({
      viewport: { width: size.width, height: size.height },
      deviceScaleFactor: 2,
      locale: "zh-CN",
      colorScheme: "dark",
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));
    const health = watchHealth(page);
    const shot = (name) => page.screenshot({ path: path.join(out, `${size.id}-${name}.png`) });
    const settle = () => page.waitForTimeout(450);

    const url = await server.url;
    await page.goto(size.shell ? url.replace("/#", `/?shell=${size.shell}#`) : url);
    await page.locator("text=新对话").first().waitFor({ timeout: 8000 });
    step("令牌不留在地址栏", (await page.evaluate(() => location.hash)) === "");
    // 等首页组件挂出且入场动画（data-enter）播完再截首页，避免截到动画前透明度 0 的空画布
    await page.locator("[data-enter-tile]").first().waitFor({ state: "attached", timeout: 6000 }).catch(() => {});
    await page.waitForFunction(() => !document.querySelector("[data-enter]"), { timeout: 6000 }).catch(() => {});
    await page.waitForTimeout(120);
    await shot("0-home");
    await checkHomeLayout({ page, size, step, shot });
    const overflow = () =>
      page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    step("首页不出横向滚动", (await overflow()) <= 0, `多出 ${await overflow()}px`);
    await checkEditInterruptible({ page, size, step });

    await checkDesktopOrMid(page, size, step, shot, settle);

    await checkControlsAndSettings({ page, size, step, shot, settle });
    await checkFolderPicker({ page, size, step, shot, settle });

    step("对话页不出横向滚动", (await overflow()) <= 0, `多出 ${await overflow()}px`);
    step("页面没有报错", errors.length === 0, errors.join(" | "));
    await health(step);
    await shot("4-end");
  } catch (err) {
    step("走完全程", false, String(err?.message ?? err).split("\n")[0].slice(0, 200));
  } finally {
    await browser.close();
    server.stop();
  }
  return { lines, failed };
}

fs.mkdirSync(out, { recursive: true });
const { chromium } = await loadPlaywright();
let failed = 0;
if (hasFlag("themes")) {
  failed += await runThemePatrol({ chromium, startServer, out });
} else {
  for (const size of SIZES) {
    const result = await checkSize(chromium, size);
    for (const line of result.lines) console.log(line);
    failed += result.failed;
    const tabs = await checkTabMenu({ chromium, startServer, size, out });
    for (const line of tabs.lines) console.log(line);
    failed += tabs.failed;
    const reduced = await checkReducedMotion({ chromium, startServer, size });
    for (const line of reduced.lines) console.log(line);
    failed += reduced.failed;
    const dismiss = await checkDismiss({ chromium, startServer, size });
    for (const line of dismiss.lines) console.log(line);
    failed += dismiss.failed;
    const dispatch = await checkDispatch({ chromium, startServer, size, out });
    for (const line of dispatch.lines) console.log(line);
    failed += dispatch.failed;
    const jobsCheck = await checkJobs({ chromium, startServer, size, out });
    for (const line of jobsCheck.lines) console.log(line);
    failed += jobsCheck.failed;
    const compact = await checkCompact({ chromium, startServer, size, out });
    for (const line of compact.lines) console.log(line);
    failed += compact.failed;
    const steer = await checkSteer({ chromium, startServer, size, out });
    for (const line of steer.lines) console.log(line);
    failed += steer.failed;
    const queued = await checkQueue({ chromium, startServer, size });
    for (const line of queued.lines) console.log(line);
    failed += queued.failed;
    const memo = await checkMemoViews({ chromium, startServer, size, out });
    for (const line of memo.lines) console.log(line);
    failed += memo.failed;
    const attach = await checkAttachments({ chromium, startServer, size, out });
    for (const line of attach.lines) console.log(line);
    failed += attach.failed;
    const missingFolder = await checkMissingFolder({ chromium, startServer, size, out });
    for (const line of missingFolder.lines) console.log(line);
    failed += missingFolder.failed;
    const projectSettings = await checkProjects({ chromium, startServer, size, out });
    for (const line of projectSettings.lines) console.log(line);
    failed += projectSettings.failed;
    const askVisible = await checkAskVisible({ chromium, startServer, size, out });
    for (const line of askVisible.lines) console.log(line);
    failed += askVisible.failed;
    const loadFailed = await checkLoadFailed({ chromium, startServer, size, out });
    for (const line of loadFailed.lines) console.log(line);
    failed += loadFailed.failed;
  }
  if (!arg("size")) {
    const island = await checkIsland({ chromium, startServer, out });
    for (const line of island.lines) console.log(line);
    failed += island.failed;
    const update = await checkUpdatePlan({ chromium, startServer, out });
    for (const line of update.lines) console.log(line);
    failed += update.failed;
  }
  console.log(`截图在 ${out}`);
}
console.log(failed === 0 ? "WEB 全部通过" : `WEB ${failed} 处没过`);
process.exit(failed === 0 ? 0 : 1);
