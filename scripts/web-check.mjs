#!/usr/bin/env node
/**
 * 无头自查（docs/rules/09-testing.md §8，adr-024 §4）：不起 Electron、桌面上什么都不出现。
 * 每种尺寸起一个只放内存的服务（server/src/headless/index.ts），无头 Chromium 打开界面，
 * 走一遍会话工作台的操作，每一步核对版面、存截图。结果一行一条：WEB <尺寸> <哪一步>=通过 / 没过（实际值）。
 *
 *   node scripts/web-check.mjs [--out=<截图目录>] [--size=wide|mid|phone]
 *
 * 浏览器用本机全局装的 Playwright（不是仓库的依赖）：没有就 npm i -g playwright && npx playwright install chromium。
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const out = path.resolve(arg("out") ?? path.join(root, "tmp", "web-shots"));

/** 三种形态（product.md 第 116 条）：电脑浏览器、小窗口、iPhone */
const SIZES = [
  { id: "wide", name: "宽 1280×800", width: 1280, height: 800 },
  { id: "mid", name: "中 820×600", width: 820, height: 600 },
  { id: "phone", name: "窄 390×844", width: 390, height: 844, touch: true },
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
  return import(pathToFileURL(found).href);
}

/** 起一个无头服务，等它打出 READY <地址> */
function startServer() {
  const child = spawn(process.execPath, [path.join(root, "server/src/headless/index.ts")], {
    stdio: ["ignore", "pipe", "inherit"],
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
      isMobile: Boolean(size.touch),
      hasTouch: Boolean(size.touch),
      locale: "zh-CN",
      colorScheme: "dark",
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));
    const shot = (name) => page.screenshot({ path: path.join(out, `${size.id}-${name}.png`) });
    const settle = () => page.waitForTimeout(450);
    const tap = (locator) => (size.touch ? locator.tap() : locator.click());

    await page.goto(await server.url);
    await page.locator("text=新对话").first().waitFor({ timeout: 8000 });
    step("令牌不留在地址栏", (await page.evaluate(() => location.hash)) === "");
    await shot("0-home");
    const overflow = () =>
      page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    step("首页不出横向滚动", (await overflow()) <= 0, `多出 ${await overflow()}px`);

    await tap(page.locator("text=新对话").first());
    await page.locator("[data-chat-panel]").waitFor({ timeout: 8000 });
    await settle();
    let groups = await readGroups(page);
    step("默认只显示对话", groups.length === 1 && groups[0].id === "chat", groups.map((g) => g.id).join("、"));
    await shot("1-chat");

    const bar = page.locator("[data-workbench-bar] button");
    const toggle = async (label) => {
      await tap(bar.and(page.locator(`[aria-label="${label}"]`)));
      await settle();
      groups = await readGroups(page);
      return groups;
    };
    const find = (id) => groups.find((g) => g.id === id);
    const chat = () => find("chat");
    const inView = () => groups.every((g) => g.left >= 0 && g.left + g.width <= size.width + 1);

    if ((await bar.count()) === 0) {
      step("顶栏有视图开关", false, "一个都没有");
      return { lines, failed };
    }
    if ((await bar.and(page.locator('[aria-label="文件"]')).count()) > 0) {
      await toggle("文件");
      const tree = find("bench/tree");
      step("文件开在对话左边", Boolean(tree) && tree.left + tree.width <= chat().left + 2, JSON.stringify(tree));
      await toggle("预览");
      const preview = find("bench/preview");
      // 让不出地方时不开是对的；开了就必须在右边
      step("预览开在对话右边（放不下就不开）", !preview || preview.left >= chat().left + chat().width - 2, JSON.stringify(preview));
      await toggle("Git");
      const git = find("bench/git");
      step("Git 开在下面", !git || git.top >= chat().top + chat().height - 2, JSON.stringify(git));
      step("对话不被挤到保底以下", chat().width >= 380 && chat().height >= 220, `${chat().width}×${chat().height}`);
      step("各块都在窗口里", inView(), groups.map((g) => `${g.id}@${g.left}+${g.width}`).join(" "));
      await shot("2-views");

      if (tree) {
        await toggle("文件");
        step("再点一下关掉", !find("bench/tree"));
        await toggle("文件");
        const again = find("bench/tree");
        step("重开回原处", Boolean(again) && Math.abs(again.left - tree.left) <= 2 && Math.abs(again.width - tree.width) <= 2, `${tree.left}+${tree.width} → ${again?.left}+${again?.width}`);
      }
      const before = groups.map((g) => g.id).sort().join("、");
      await page.waitForTimeout(700);
      await page.reload();
      await page.locator("[data-chat-panel]").waitFor({ timeout: 8000 }).catch(() => {});
      await settle();
      groups = await readGroups(page);
      // 刷新后外层版面回到首页的话，对话面板要重新点开
      if (groups.length === 0) {
        await tap(page.locator("text=新对话").first());
        await settle();
        groups = await readGroups(page);
      }
      step("刷新后版面还在", groups.map((g) => g.id).sort().join("、") === before, `${before} → ${groups.map((g) => g.id).sort().join("、")}`);
    } else {
      step("窄的时候开关都收进下拉", (await bar.count()) === 1, `${await bar.count()} 个按钮`);
    }

    await tap(page.locator('[data-workbench-bar] button[aria-label="更多视图"]'));
    await settle();
    await shot("3-menu");
    const reset = page.locator("text=回到只有对话");
    if ((await reset.count()) > 0) {
      await tap(reset);
      await settle();
      groups = await readGroups(page);
      step("回到只有对话", groups.length === 1 && groups[0].id === "chat", groups.map((g) => g.id).join("、"));
    } else {
      await page.keyboard.press("Escape");
    }
    step("对话页不出横向滚动", (await overflow()) <= 0, `多出 ${await overflow()}px`);
    step("页面没有报错", errors.length === 0, errors.join(" | "));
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
for (const size of SIZES) {
  const result = await checkSize(chromium, size);
  for (const line of result.lines) console.log(line);
  failed += result.failed;
}
console.log(`截图在 ${out}`);
console.log(failed === 0 ? "WEB 全部通过" : `WEB ${failed} 处没过`);
process.exit(failed === 0 ? 0 : 1);
