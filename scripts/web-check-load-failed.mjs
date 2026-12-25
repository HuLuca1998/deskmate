/**
 * 读取失败的样子（DESKMATE_SEED=team）：请求不自动重试，失败以前会被画成「还没有角色」这样的空态。
 * 掐断角色清单的接口再开「子代理」：要看到「没取到」和重试键，而不是空态；点重试会再取一次；接口恢复后角色出来。
 */
import path from "node:path";

export async function checkLoadFailed({ chromium, startServer, size, out }) {
  const server = startServer({ DESKMATE_SEED: "team" });
  const browser = await chromium.launch({ headless: true });
  const lines = [];
  let failed = 0;
  const step = (what, ok, actual) => {
    if (!ok) failed++;
    lines.push(`WEB ${size.name} [读取失败] ${what}=${ok ? "通过" : "没过"}${actual === undefined ? "" : `（${actual}）`}`);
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
    const shot = (name) => page.screenshot({ path: path.join(out, `${size.id}-${name}.png`) });
    const settle = () => page.waitForTimeout(400);
    const ROLES = "**/api/v1/roles/listRoles*";
    let asked = 0;
    await page.route(ROLES, (route) => {
      asked++;
      return route.abort();
    });
    // 示例数据还在往里灌时，roles.changed 推送会把整份清单直接送到界面，失败的样子就看不到了：
    // 这一条拦在页面外面，别的推送照常过
    await page.routeWebSocket(/./, (ws) => {
      const upstream = ws.connectToServer();
      upstream.onMessage((message) => {
        if (!String(message).includes('"roles.changed"')) ws.send(message);
      });
    });

    const url = await server.url;
    await page.goto(size.shell ? url.replace("/#", `/?shell=${size.shell}#`) : url);
    await page.locator("[data-menu-pane]").waitFor({ timeout: 8000 });
    await settle();
    await page.locator("[data-menu-pane] >> text=子代理").first().click();
    await page.locator("[data-roles-panel]").waitFor({ timeout: 8000 });
    const block = page.locator("[data-roles-panel] [data-load-failed]");
    const shown = await block
      .waitFor({ timeout: 5000 })
      .then(() => true)
      .catch(() => false);
    const cards = await page.locator("[data-role-card]").count();
    step("角色清单没取到时显示「没取到」和重试，不画成空态", shown && cards === 0, `提示 ${shown}，角色卡 ${cards}`);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    step("读取失败时无横向滚动", overflow <= 0, `${overflow}px`);
    if (size.id === "wide") {
      await shot("load-failed-dark");
      await page.emulateMedia({ colorScheme: "light" });
      await settle();
      await shot("load-failed-light");
      await page.emulateMedia({ colorScheme: "dark" });
    }

    // 接口还断着时点重试：真的又去取了一次
    const before = asked;
    const clicked = await block
      .locator("button")
      .click({ timeout: 1500 })
      .then(() => true)
      .catch(() => false);
    await settle();
    step("点重试会再取一次", clicked && asked > before, clicked ? `${before} → ${asked} 次请求` : "没点到重试键");

    await page.unroute(ROLES);
    await block.locator("button").click({ timeout: 1500 }).catch(() => {});
    const back = await page
      .locator("[data-role-card]")
      .first()
      .waitFor({ timeout: 5000 })
      .then(() => true)
      .catch(() => false);
    step("接口恢复后角色出来、提示收掉", back && (await block.count()) === 0, `角色 ${back}`);
    step("读取失败这一段没有页面错误", errors.length === 0, errors.join(" | "));
  } catch (err) {
    step("读取失败自查跑完", false, String(err).slice(0, 200));
  } finally {
    await browser.close();
    server.stop();
  }
  return { lines, failed };
}
