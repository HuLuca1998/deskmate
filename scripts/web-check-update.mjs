/**
 * 「关于与更新」小更新 / 完整更新预告的无头自查（adr-006 补记 2026-12-14）：
 * 用 DESKMATE_SEED=update 与 DESKMATE_SEED=update-full 各起一次假发布页服务，
 * 打开设置 →「关于与更新」，断言预告方案与大小，深浅主题各截一张图；不点「更新并重启」。
 */
import path from "node:path";

const CASES = [
  { seed: "update", plan: "patch", label: "小更新", sizeText: "3.5 MB" },
  { seed: "update-full", plan: "full", label: "完整更新", sizeText: "119.2 MB" },
];

async function runCase({ chromium, startServer, out, item, step }) {
  const server = startServer({ DESKMATE_SEED: item.seed });
  const browser = await chromium.launch({ headless: true });
  try {
    const readyUrl = await server.url;
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 2,
      locale: "zh-CN",
      colorScheme: "dark",
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));

    await page.goto(readyUrl);
    await page.locator("text=新对话").first().waitFor({ timeout: 8000 });
    await page.locator('button[aria-label="主人菜单"]').first().click();
    await page.locator('[role="menuitem"]', { hasText: "设置" }).first().click();
    await page.locator('[role="dialog"]').waitFor({ state: "visible", timeout: 8000 });
    await page.locator('[role="dialog"] nav button[aria-label="关于与更新"]').first().click();

    // --test 模式不自动跑定时检查，点一次「检查更新」触发假发布页查询
    const checkBtn = page.locator('[role="dialog"] button[aria-label="检查更新"]').first();
    await checkBtn.waitFor({ state: "visible", timeout: 8000 });
    await page.waitForFunction(
      () => !document.querySelector('[role="dialog"] button[aria-label="检查更新"]')?.hasAttribute("disabled"),
      null,
      { timeout: 8000 },
    );
    await checkBtn.click();

    const note = page.locator("[data-update-apply-note]");
    await note.waitFor({ state: "visible", timeout: 10_000 });
    await page
      .waitForFunction(
        ({ label, sizeText }) => {
          const text = document.querySelector("[data-update-apply-note]")?.textContent ?? "";
          return text.includes(label) && text.includes(sizeText);
        },
        { label: item.label, sizeText: item.sizeText },
        { timeout: 10_000 },
      )
      .catch(() => {});
    await page.waitForTimeout(300);

    const info = await page.evaluate(() => {
      const el = document.querySelector("[data-update-apply-note]");
      const dialog = document.querySelector('[role="dialog"]');
      const pane = dialog?.querySelector(".overflow-y-auto");
      return {
        plan: el?.getAttribute("data-update-plan") ?? null,
        text: el?.textContent?.replace(/\s+/g, " ").trim() ?? "",
        overflow: pane ? pane.scrollWidth - pane.clientWidth : 0,
      };
    });
    step(
      `${item.label}（${item.seed}）显示方案、版本与大小`,
      info.plan === item.plan &&
        info.text.includes(item.label) &&
        info.text.includes(item.sizeText) &&
        info.text.includes("99.0.0"),
      JSON.stringify(info),
    );
    step(`${item.label}设置页无横向滚动`, info.overflow <= 1, `${info.overflow}px`);

    await page.screenshot({ path: path.join(out, `update-${item.plan}-dark.png`) });
    await page.emulateMedia({ colorScheme: "light" });
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(out, `update-${item.plan}-light.png`) });

    step(`${item.label}没有页面错误`, errors.length === 0, errors.slice(0, 2).join(" | "));
    await context.close();
  } catch (err) {
    step(`${item.label}跑完`, false, String(err?.message ?? err).split("\n")[0].slice(0, 200));
  } finally {
    await browser.close();
    server.stop();
  }
}

export async function checkUpdatePlan({ chromium, startServer, out }) {
  const lines = [];
  let failed = 0;
  const step = (what, ok, actual) => {
    if (!ok) failed++;
    lines.push(`WEB 更新方案 ${what}=${ok ? "通过" : "没过"}${actual === undefined ? "" : `（${actual}）`}`);
  };
  for (const item of CASES) {
    await runCase({ chromium, startServer, out, item, step });
  }
  return { lines, failed };
}
