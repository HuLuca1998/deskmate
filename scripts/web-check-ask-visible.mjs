/**
 * 等主人拍板的权限卡一定看得见（2026-12-23 走查复现的那条路）：
 * 发 demo → 发 busy 600 → 忙的时候再发一句 → 停止 → 发 perm。以前这时列表没在跟随，
 * 权限卡出现在输入框底下，主人只看到一行「等你答复」。要求：卡上的按钮整个在视口里、在输入框上方。
 */
import path from "node:path";

export async function checkAskVisible({ chromium, startServer, size, out }) {
  const server = startServer();
  const browser = await chromium.launch({ headless: true });
  const lines = [];
  let failed = 0;
  const step = (what, ok, actual) => {
    if (!ok) failed++;
    lines.push(`WEB ${size.name} [权限卡] ${what}=${ok ? "通过" : "没过"}${actual === undefined ? "" : `（${actual}）`}`);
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
    const url = await server.url;
    await page.goto(size.shell ? url.replace("/#", `/?shell=${size.shell}#`) : url);
    await page.locator("text=新对话").first().waitFor({ timeout: 8000 });
    await page.locator("text=新对话").first().click();
    const input = page.locator("[data-chat-panel] textarea").first();
    await input.waitFor({ timeout: 8000 });
    const send = async (text) => {
      await input.click();
      await input.fill(text);
      await input.press("Enter");
    };
    await send("demo");
    await page.locator("text=Want me to add that test now?").first().waitFor({ timeout: 30_000 });
    await send("busy 600");
    await page.locator('[data-composer] button[aria-label*="停"]').first().waitFor({ timeout: 10_000 });
    await send("second message while busy");
    await page.locator('[data-composer] button[aria-label*="停"]').first().click();
    await page.waitForTimeout(600);
    await send("perm");
    const button = page.locator("[data-ask-pending] button").first();
    const appeared = await button
      .waitFor({ state: "attached", timeout: 15_000 })
      .then(() => true)
      .catch(() => false);
    await page.waitForTimeout(500);
    const box = appeared ? await button.boundingBox() : null;
    const composer = await page.locator("[data-composer]").first().boundingBox();
    const visible = box !== null && composer !== null && box.y >= 0 && box.y + box.height <= composer.y + 1;
    step(
      "停止、再发话之后来的权限卡在输入框上方看得见",
      visible,
      box && composer ? `按钮 ${Math.round(box.y)}–${Math.round(box.y + box.height)}，输入框从 ${Math.round(composer.y)} 起，视口高 ${size.height}` : "没出现",
    );
    if (size.id === "wide") await page.screenshot({ path: path.join(out, `${size.id}-ask-visible-dark.png`) });
    step("这一段没有页面错误", errors.length === 0, errors.join(" | "));
  } catch (err) {
    step("权限卡自查跑完", false, String(err).slice(0, 200));
  } finally {
    await browser.close();
    server.stop();
  }
  return { lines, failed };
}
