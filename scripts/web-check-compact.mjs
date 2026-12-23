/**
 * 上下文用量菜单的无头自查（product.md 第 153 条，假 agent）：
 * 1. 用量条点开是一张菜单：用量、压缩线几档、「现在就压缩」；不给超过窗口的档，低于当前用量的标出来（深浅截图）；
 * 2. 只用键盘也选得到；选了存得住，再开还在；
 * 3. 「现在就压缩」之后用量降下来；
 * 4. 新建角色里也能选压缩线，存了在角色卡上看得到。
 */
import path from "node:path";

export async function checkCompact({ chromium, startServer, size, out }) {
  const server = startServer({ DESKMATE_SEED: "team" });
  const browser = await chromium.launch({ headless: true });
  const lines = [];
  let failed = 0;
  const step = (what, ok, actual) => {
    if (!ok) failed++;
    lines.push(`WEB ${size.name} [压缩] ${what}=${ok ? "通过" : "没过"}${actual === undefined ? "" : `（${actual}）`}`);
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
    const settle = () => page.waitForTimeout(350);
    const both = async (name) => {
      for (const scheme of ["light", "dark"]) {
        await page.emulateMedia({ colorScheme: scheme });
        await settle();
        await page.screenshot({ path: path.join(out, `${size.id}-${name}-${scheme}.png`) });
      }
    };
    const url = await server.url;
    await page.goto(size.shell ? url.replace("/#", `/?shell=${size.shell}#`) : url);
    await page.locator("text=新对话").first().waitFor({ timeout: 8000 });
    await page.locator("text=新对话").first().click();
    const input = page.locator("[data-chat-panel] textarea").first();
    await input.waitFor({ timeout: 8000 });
    await input.fill("full");
    await input.press("Enter");
    const meter = page.locator("[data-composer-usage]").first();
    await meter.waitFor({ timeout: 8000 });
    await settle();

    // ---- 1. 菜单 ----
    await input.focus();
    await meter.hover();
    await page.waitForTimeout(500);
    step(
      "鼠标路过不打开、不抢输入框的焦点",
      (await page.locator("[data-context-menu]").count()) === 0 &&
        (await input.evaluate((el) => el === document.activeElement)),
    );
    await meter.click();
    const menu = page.locator("[data-context-menu]");
    await menu.waitFor({ timeout: 5000 });
    await settle();
    const values = await menu.locator("[data-compact-at]").evaluateAll((els) => els.map((e) => e.dataset.compactAt));
    step("几档都在，不给超过窗口的", values.join() === "auto,100000,150000,200000,300000", values.join());
    step("没定过是自动", (await menu.locator('[data-compact-at="auto"]').getAttribute("aria-checked")) === "true");
    step("低于当前用量的标了「下次发话前就会压缩」", (await menu.getByText("下次发话前就会压缩").count()) === 4);
    const box = await menu.boundingBox();
    step("菜单整张在窗口里", !!box && box.x >= 0 && box.y >= 0 && box.x + box.width <= size.width, JSON.stringify(box));
    await both("compact-menu");

    // ---- 2. 键盘选、存得住 ----
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached", timeout: 3000 });
    await page.mouse.move(5, 5);
    await meter.focus();
    await page.keyboard.press("Enter");
    await menu.waitFor({ timeout: 3000 });
    await settle();
    const seen = [];
    for (let i = 0; i < 8; i++) {
      const at = await page.evaluate(() => document.activeElement?.getAttribute("data-compact-at"));
      seen.push(at);
      if (at === "200000") break;
      await page.keyboard.press("ArrowDown");
    }
    await page.keyboard.press("Enter");
    await settle();
    if (await menu.count()) await page.keyboard.press("Escape");
    await settle();
    await meter.click();
    await menu.waitFor({ timeout: 3000 });
    step(
      "键盘选了 200k，再开还在",
      (await menu.locator('[data-compact-at="200000"]').getAttribute("aria-checked")) === "true",
      `焦点走过 ${seen.join(" → ")}`,
    );

    // ---- 3. 现在就压缩 ----
    const before = await meter.innerText();
    await menu.locator("[data-compact-now]").click();
    await page
      .waitForFunction((b) => document.querySelector("[data-composer-usage]")?.textContent !== b, before, {
        timeout: 8000,
      })
      .catch(() => {});
    const after = await meter.innerText();
    step("现在就压缩：用量降下来", after.includes("5%") && after !== before, `${before} → ${after}`);

    // ---- 4. 角色 ----
    await page.goto("about:blank");
    await page.goto(size.shell ? url.replace("/#", `/?shell=${size.shell}#`) : url);
    await page.locator("[data-menu-pane]").waitFor({ timeout: 8000 });
    await page.locator("[data-menu-pane] >> text=子代理").first().click();
    await page.locator("[data-roles-new]").click();
    await page.locator("[data-role-dialog]").waitFor({ timeout: 5000 });
    await page.locator("[data-role-name]").fill("Long reader");
    await page.locator("[data-role-code]").fill("long-reader");
    await page.locator("[data-role-intro]").fill("Reads long material patiently.");
    const pick = page.locator("[data-role-compact] button");
    await pick.scrollIntoViewIfNeeded();
    await pick.click();
    await page.getByRole("menuitem", { name: "到 200k 时" }).click();
    await settle();
    await both("compact-role");
    await page.locator("[data-role-save]").click();
    const card = page.locator('[data-role-card="long-reader"]');
    await card.waitFor({ timeout: 5000 });
    await card.scrollIntoViewIfNeeded();
    const text = await card.innerText();
    step("角色卡上是人话，不露键名", text.includes("到 200k 时") && !text.includes("compact_at"));
    await both("compact-card");
    step("没有页面错误", errors.length === 0, errors.join(" | ") || undefined);
  } catch (err) {
    step("走完整套", false, String(err).slice(0, 300));
  } finally {
    await browser.close();
    server.stop();
  }
  return { lines, failed };
}
