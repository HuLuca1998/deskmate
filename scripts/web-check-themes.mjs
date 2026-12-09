/**
 * 主题巡检（`node scripts/web-check.mjs --themes`）：
 * 宽档（1280×800）遍历每个内置方案与自定义方案的深浅两套，各存三张截图：
 *   1. home（首页）
 *   2. chat（开着左文件、右预览、下 Git 三个视图的对话工作台）
 *   3. settings（设置 → 外观页）
 * 并用浏览器计算样式实测：菜单与内容之间、对话与工具视图之间的分界线对比度是否达到 THEME_RULES.borderStrongMin，
 * 以及 L0（菜单）、L1（工具视图）、L2（对话）三层底色是否两两不同。
 */
import fs from "node:fs";
import path from "node:path";
import { contrast } from "../server/src/contract/theme/color.ts";
import { CUSTOM_ID, PALETTES, THEME_RULES } from "../server/src/contract/theme/themes.ts";

/** 解析浏览器 getComputedStyle 返回的 rgb(...) / rgba(...) 为 #rrggbb */
function rgbToHex(raw) {
  const m = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(raw ?? "");
  if (!m) return null;
  return `#${[m[1], m[2], m[3]]
    .map((n) => Number(n).toString(16).padStart(2, "0"))
    .join("")}`;
}

/** 经无头服务 HTTP 接口切方案与明暗，走真实 settings.changed 推送链路 */
async function setTheme(baseUrl, token, palette, scheme) {
  const res = await fetch(`${baseUrl}/api/v1/settings/updateSettings`, {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ appearance: { palette, mode: scheme } }),
  });
  if (!res.ok) throw new Error(`切换主题失败: ${palette}/${scheme} (${res.status})`);
}

/** 量菜单与当前内容、以及工作台对话与工具视图之间的底色和分界线 */
async function measureBoundaries(page) {
  return page.evaluate(() => {
    const menuGroup = document.querySelector(".dv-groupview[data-menu]");
    const menuInner = document.querySelector("[data-menu-pane] > div");
    const contentGroup = document.querySelector(".dv-groupview:not([data-menu]) .dv-content-container");
    const wb = document.querySelector("[data-workbench]");
    const chat = document.querySelector("[data-workbench-chat]");
    const view = document.querySelector("[data-workbench-view]");
    return {
      menuBg: menuInner ? getComputedStyle(menuInner).backgroundColor : "",
      menuDivider: menuGroup ? getComputedStyle(menuGroup, "::after").backgroundColor : "",
      contentBg: contentGroup ? getComputedStyle(contentGroup).backgroundColor : "",
      wbDivider: wb ? getComputedStyle(wb).backgroundColor : "",
      chatBg: chat ? getComputedStyle(chat).backgroundColor : "",
      toolBg: view ? getComputedStyle(view).backgroundColor : "",
    };
  });
}

export async function runThemePatrol({ chromium, startServer, out }) {
  const dir = path.join(out, "themes");
  fs.mkdirSync(dir, { recursive: true });
  const server = startServer();
  const browser = await chromium.launch({ headless: true });
  const lines = [];
  let failed = 0;
  const step = (what, ok, actual) => {
    if (!ok) failed++;
    lines.push(`THEME ${what}=${ok ? "通过" : "没过"}${actual === undefined ? "" : `（${actual}）`}`);
  };

  try {
    const readyUrl = await server.url;
    const parsed = new URL(readyUrl);
    const token = new URLSearchParams(parsed.hash.replace(/^#/, "")).get("token") ?? "";
    const baseUrl = parsed.origin;

    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 2,
      locale: "zh-CN",
      colorScheme: "dark",
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));
    const settle = () => page.waitForTimeout(380);

    await page.goto(readyUrl);
    await page.locator("text=新对话").first().waitFor({ timeout: 8000 });
    await settle();

    // 先把对话面板与左/右/下三个工作台视图一次开齐，后续切主题只需在首页 / 对话 / 设置之间来回切
    await page.locator("text=新对话").first().click();
    await page.locator("[data-chat-panel]").waitFor({ timeout: 8000 });
    await settle();
    const bar = page.locator("[data-workbench-bar] button");
    for (const label of ["文件", "预览", "Git"]) {
      await bar.and(page.locator(`[aria-label="${label}"]`)).click();
      await settle();
    }

    const paletteIds = [...PALETTES.map((p) => p.id), CUSTOM_ID];
    const schemes = ["dark", "light"];
    const minLine = THEME_RULES.borderStrongMin;

    for (const palette of paletteIds) {
      for (const scheme of schemes) {
        const tag = `${palette}-${scheme}`;
        await setTheme(baseUrl, token, palette, scheme);
        await page.waitForFunction(
          (isDark) => document.documentElement.classList.contains("dark") === isDark,
          scheme === "dark",
          { timeout: 5000 },
        );
        await settle();

        // 1. 对话（开着左文件、右预览、下 Git 三视图）+ 实测分界线对比度
        await page.locator("nav >> text=新对话").first().click();
        await page.locator("[data-workbench-chat]").waitFor({ timeout: 5000 });
        await settle();
        const chatM = await measureBoundaries(page);
        const menuBg = rgbToHex(chatM.menuBg);
        const menuLine = rgbToHex(chatM.menuDivider);
        const wbLine = rgbToHex(chatM.wbDivider);
        const chatBg = rgbToHex(chatM.chatBg);
        const toolBg = rgbToHex(chatM.toolBg);

        const cMenuLeft = menuLine && menuBg ? contrast(menuLine, menuBg) : 0;
        const cMenuRight = menuLine && toolBg ? contrast(menuLine, toolBg) : 0;
        const cWbChat = wbLine && chatBg ? contrast(wbLine, chatBg) : 0;
        const cWbTool = wbLine && toolBg ? contrast(wbLine, toolBg) : 0;
        const layersDistinct = Boolean(menuBg && toolBg && chatBg && menuBg !== toolBg && toolBg !== chatBg);
        const linesOk =
          cMenuLeft >= minLine && cMenuRight >= minLine && cWbChat >= minLine && cWbTool >= minLine;

        step(
          `${tag} 三层底色分离且菜单/工作台分界线对比 ≥ ${minLine}`,
          layersDistinct && linesOk,
          `L0=${menuBg} L1=${toolBg} L2=${chatBg} | 菜单线 ${cMenuLeft.toFixed(2)}/${cMenuRight.toFixed(2)} | 工作台线 ${cWbChat.toFixed(2)}/${cWbTool.toFixed(2)}`,
        );
        await page.screenshot({ path: path.join(dir, `${tag}-chat.png`) });

        // 2. 首页 + 菜单与首页分界线检查（等切换主题的错峰入场播完再截全貌）
        await page.locator("nav >> text=首页").first().click();
        await page.waitForTimeout(800);
        const homeM = await measureBoundaries(page);
        const homeBg = rgbToHex(homeM.contentBg);
        const cHomeMenu = menuLine && homeBg ? contrast(menuLine, homeBg) : 0;
        step(
          `${tag} 首页菜单分界线对比 ≥ ${minLine}`,
          Boolean(homeBg && menuBg && homeBg !== menuBg && cHomeMenu >= minLine),
          `menu=${menuBg} home=${homeBg} line=${menuLine} contrast=${cHomeMenu.toFixed(2)}`,
        );
        await page.screenshot({ path: path.join(dir, `${tag}-home.png`) });

        // 3. 设置（外观页）
        await page.locator('[aria-label="主人菜单"]').click();
        await page.locator('[role="menuitem"]:has-text("设置")').click();
        await page.locator('[data-slot="dialog-content"]').waitFor({ timeout: 5000 });
        const lookTab = page.locator('[data-slot="dialog-content"] nav button:has-text("外观")');
        if ((await lookTab.count()) > 0) await lookTab.first().click();
        await settle();
        await page.screenshot({ path: path.join(dir, `${tag}-settings.png`) });
        await page.keyboard.press("Escape");
        await page.locator('[data-slot="dialog-content"]').waitFor({ state: "hidden", timeout: 5000 });
        await settle();
      }
    }

    step("主题巡检全程无页面报错", errors.length === 0, errors.join(" | "));
  } catch (err) {
    step("主题巡检走完全程", false, String(err?.message ?? err).split("\n")[0].slice(0, 200));
  } finally {
    await browser.close();
    server.stop();
  }

  for (const line of lines) console.log(line);
  console.log(`主题巡检截图在 ${dir}`);
  return failed;
}
