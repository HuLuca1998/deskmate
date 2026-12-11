/**
 * 插件无头自查（make plugin-check P=<插件仓库>，adr-030 §5）：不起 Electron、不碰主人的数据。
 * 起一个测试态的服务（放着一首假的正在播放）把这个插件仓库装上，在无头 Chromium 里把它的每个页面真开一遍：
 * 菜单页（三种尺寸）、桌面卡片（声明的尺寸，大窗口也开）、工作台视图（宽档）、组件库里的组件；深浅两套主题各一遍。
 * 每个页面要：iframe 载进来、页面里有东西、没有没接住的错、经父页面转的调用没有回错。
 * 后台：进程在跑，页面都关了以后量 5 秒 CPU 和内存。截图存到 tmp/plugin-shots/<插件>/。
 */

import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { pluginPanelId } from "../client/src/plugins/plugin-panels.ts";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const dirArg = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (!dirArg) {
  console.error("用法：node scripts/plugin-check.mjs <插件仓库目录>（make plugin-check P=<目录>）");
  process.exit(2);
}
const dir = path.resolve(dirArg);
const manifest = JSON.parse(fs.readFileSync(path.join(dir, "deskmate-plugin.json"), "utf8"));
const id = manifest.id;
const out = path.join(root, "tmp", "plugin-shots", id);
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const SIZES = [
  { id: "wide", width: 1280, height: 800 },
  { id: "mid", width: 820, height: 600 },
  { id: "phone", width: 390, height: 844 },
];

let failed = 0;
function step(name, ok, detail = "") {
  if (!ok) failed++;
  console.log(`PLUGIN ${id} ${name}=${ok ? "通过" : "没过"}（${detail}）`);
}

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

/** 起测试态服务、装上这个插件；回地址、令牌、服务的进程号和「装上了没有」 */
function startServer() {
  const child = spawn(process.execPath, [path.join(root, "server/src/serve.ts"), "--test", "--seed=media", `--plugin=${dir}`], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let err = "";
  child.stderr.on("data", (c) => {
    err += c;
  });
  const ready = new Promise((resolve, reject) => {
    let text = "";
    child.stdout.on("data", (chunk) => {
      text += chunk;
      const m = /READY (\S+)/.exec(text);
      if (!m) return;
      const url = new URL(m[1]);
      resolve({ base: url.origin, token: new URLSearchParams(url.hash.slice(1)).get("token"), stderr: () => err });
    });
    child.on("exit", (code) => reject(new Error(`服务退出了（${code}）：${err.slice(-2000)}`)));
  });
  return { ready, pid: child.pid, stop: () => child.kill("SIGTERM") };
}

async function api(s, route, body) {
  const res = await fetch(`${s.base}${route}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${s.token}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return (await res.json()).data;
}

async function setScheme(s, mode) {
  await fetch(`${s.base}/api/v1/settings/updateSettings`, {
    method: "PUT",
    headers: { authorization: `Bearer ${s.token}`, "content-type": "application/json" },
    body: JSON.stringify({ appearance: { mode } }),
  });
}

/** 这个插件的后台进程：服务的子进程里跑 runner 的那个 */
function backendPid(servePid) {
  const lines = execFileSync("ps", ["-A", "-o", "pid=,ppid=,command="], { encoding: "utf8" }).split("\n");
  const hit = lines.find((l) => {
    const [pid, ppid] = l.trim().split(/\s+/);
    return Number(ppid) === servePid && /plugins\/runner\.(ts|js)/.test(l) && pid;
  });
  return hit ? Number(hit.trim().split(/\s+/)[0]) : undefined;
}

/** iframe 里有多少东西：字数加元素数（sandbox 的页面跨源，只能经 Playwright 的 Frame 读） */
async function frameContent(iframe) {
  const frame = await (await iframe.elementHandle())?.contentFrame();
  await frame?.waitForLoadState("load").catch(() => {});
  return (
    (await frame
      ?.evaluate(() => document.body.innerText.trim().length + document.body.querySelectorAll("*").length)
      .catch(() => 0)) ?? 0
  );
}

/** 记下页面里没接住的错、控制台的错、经父页面转的调用回的错 */
function watchProblems(page, problems) {
  page.on("pageerror", (e) => problems.push(`页面错：${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error" && !/React DevTools/.test(m.text())) problems.push(`控制台：${m.text().slice(0, 200)}`);
  });
  page.on("response", async (r) => {
    if (!r.url().includes("/plugins/relayPageCall")) return;
    const body = await r.json().catch(() => undefined);
    if (body && body.code !== 0) {
      const params = JSON.parse(r.request().postData() ?? "{}");
      const method = params.method === "call" ? `call:${params.params?.method}` : params.method;
      problems.push(`转调 ${method} 回错 ${body.code} ${body.msg}`);
    }
  });
}

/** 开一个页面，等插件的 iframe 载进来，看里面有没有东西、有没有错；回 iframe 里的 Frame */
async function visit(context, s, label, url, shot) {
  const page = await context.newPage();
  const problems = [];
  watchProblems(page, problems);
  await page.goto(`${s.base}${url}#token=${s.token}`);
  const iframe = page.locator(`iframe[src*="/plugins/${id}/"]`).first();
  const loaded = await iframe.waitFor({ timeout: 15_000 }).then(
    () => true,
    () => false,
  );
  let content = 0;
  if (loaded) {
    await page.waitForTimeout(2000);
    content = await frameContent(iframe);
  }
  await page.screenshot({ path: path.join(out, `${shot}.png`) });
  step(`${label} 载进来、有内容`, loaded && content > 0, loaded ? `${content}` : "没有插件的 iframe");
  step(`${label} 没有错`, problems.length === 0, problems.slice(0, 3).join(" | "));
  await page.close();
}

const server = startServer();
let s;
try {
  s = await server.ready;
  const installed = /PLUGIN_INSTALLED /.test(s.stderr());
  step("装上", installed, (/PLUGIN_INSTALL_FAILED (.*)/.exec(s.stderr()) ?? [])[1] ?? "");
  if (!installed) throw new Error("装不上，后面不用看了");
  // 有后台的等它起好
  let info;
  for (let i = 0; i < 100; i++) {
    info = (await api(s, "/api/v1/plugins/listPlugins")).plugins.find((p) => p.manifest.id === id);
    if (!manifest.main || info?.status === "running" || info?.error) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  step("开着、没出错", info?.enabled !== false && !info?.error, `status=${info?.status} error=${JSON.stringify(info?.error ?? null)}`);

  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch();
  const c = manifest.contributes ?? {};
  for (const scheme of ["dark", "light"]) {
    await setScheme(s, scheme);
    for (const size of SIZES) {
      const context = await browser.newContext({ viewport: size, locale: "zh-CN", colorScheme: scheme });
      for (const menu of c.menu ?? [])
        await visit(context, s, `${scheme} ${size.id} 菜单「${menu.title}」`, `/?pin=${pluginPanelId(id, menu.id)}`, `${scheme}-${size.id}-menu-${menu.id}`);
      if (size.id === "wide") {
        const page = await context.newPage();
        await page.goto(`${s.base}/?view=library#token=${s.token}`);
        await page.waitForTimeout(2500);
        await page.screenshot({ path: path.join(out, `${scheme}-library.png`), fullPage: true });
        await page.close();
      }
      await context.close();
    }
    for (const card of c.desktop ?? []) {
      for (const [kind, w, h] of [["card", card.width, card.height], ...(card.expanded ? [["expanded", card.expanded.width, card.expanded.height]] : [])]) {
        await api(s, "/api/v1/plugins/openDesktopCard", { id, card: card.id });
        await api(s, "/api/v1/plugins/resizeDesktopCard", { id, card: card.id, expanded: kind === "expanded" });
        const context = await browser.newContext({ viewport: { width: w, height: h }, locale: "zh-CN", colorScheme: scheme });
        await visit(context, s, `${scheme} 桌面卡片「${card.title}」${kind === "card" ? "" : "大窗口"}`, `/?view=desktop&plugin=${id}&card=${card.id}`, `${scheme}-desktop-${card.id}-${kind}`);
        await context.close();
      }
    }
    if ((c.views ?? []).length) await checkViews(browser, s, scheme, c.views);
  }
  await browser.close();

  // 页面都关了：后台应该安静
  const pid = manifest.main ? backendPid(server.pid) : undefined;
  if (manifest.main) {
    step("后台进程在跑", Boolean(pid), String(pid ?? "找不到"));
    if (pid) {
      await new Promise((r) => setTimeout(r, 3000));
      const t0 = cpuMs(pid);
      await new Promise((r) => setTimeout(r, 5000));
      const used = cpuMs(pid) - t0;
      const rss = Number(execFileSync("ps", ["-o", "rss=", "-p", String(pid)], { encoding: "utf8" }).trim());
      console.log(`PLUGIN ${id} 闲着 5 秒：CPU ${used}ms（${((used / 5000) * 100).toFixed(1)}%），内存 ${Math.round(rss / 1024)}MB`);
    }
  }
} catch (err) {
  step("跑完", false, String(err?.message ?? err).slice(0, 500));
} finally {
  server.stop();
}
console.log(failed ? `PLUGIN ${id} ${failed} 处没过` : `PLUGIN ${id} 全部通过`);
console.log(`截图在 ${path.relative(root, out)}/`);
process.exit(failed ? 1 : 0);

/** 进程累计用掉的 CPU（毫秒）：ps 的 time 是「分:秒.百分秒」 */
function cpuMs(pid) {
  const t = execFileSync("ps", ["-o", "time=", "-p", String(pid)], { encoding: "utf8" }).trim();
  const [m, sec] = t.split(":");
  return Math.round((Number(m) * 60 + Number(sec)) * 1000);
}

/** 工作台视图：开一个新对话，逐个点顶栏的视图开关 */
async function checkViews(browser, s, scheme, views) {
  const context = await browser.newContext({ viewport: SIZES[0], locale: "zh-CN", colorScheme: scheme });
  const page = await context.newPage();
  const problems = [];
  watchProblems(page, problems);
  await page.goto(`${s.base}/#token=${s.token}`);
  await page.locator("text=新对话").first().click();
  await page.locator("[data-chat-panel]").waitFor({ timeout: 8000 });
  /** 点一下视图的开关：顶栏放不下的在「更多视图」里；回 false 是哪都找不到 */
  const toggle = async (v) => {
    const button = page.locator(`[data-workbench-bar] [data-view-toggle="${id}/${v.id}"]`).first();
    if (await button.count()) {
      await button.click();
      return true;
    }
    await page.locator('[data-workbench-bar] button[aria-label="更多视图"]').click();
    const item = page.getByRole("menuitemcheckbox", { name: v.title }).first();
    const shown = await item.waitFor({ timeout: 3000 }).then(
      () => true,
      () => false,
    );
    if (shown) await item.click();
    // 勾选项点了菜单不收：收起来，别挡着下一次
    await page.keyboard.press("Escape");
    return shown;
  };
  // 一个一个开、看完关掉：同一侧的视图会互相顶掉，也免得上一轮开着的被记住
  for (const v of views) {
    const pane = page.locator(`[data-workbench-view="${id}/${v.id}"]`);
    if (!(await pane.count()) && !(await toggle(v))) {
      step(`${scheme} 视图「${v.title}」有开关`, false, "顶栏和更多视图里都没有");
      continue;
    }
    const iframe = pane.locator("iframe").first();
    const ok = await iframe.waitFor({ timeout: 10_000 }).then(
      () => true,
      () => false,
    );
    await page.waitForTimeout(2500);
    const content = ok ? await frameContent(iframe) : 0;
    const state = await pane.getAttribute("data-workbench-state").catch(() => null);
    step(`${scheme} 视图「${v.title}」载好、有内容`, ok && content > 0 && state === "ready", `state=${state} 内容=${content}`);
    await page.screenshot({ path: path.join(out, `${scheme}-view-${v.id}.png`) });
    await toggle(v);
    await page.waitForTimeout(400);
  }
  step(`${scheme} 视图没有错`, problems.length === 0, problems.slice(0, 3).join(" | "));
  await context.close();
}

