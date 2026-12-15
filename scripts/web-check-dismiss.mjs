/**
 * 「点外面就关」无头自查（06-ui §5.7，主人 2026-12-15「为什么我点击其他区域不会自动关闭啊」）：
 * 账户菜单、侧栏对话右键菜单、对话输入框底下的模型下拉，各自打开后分别点对话区、侧栏、插件页面（iframe），
 * 每次都要关；菜单开着时顶栏不是拖动区（真客户端里拖动区上的点击网页收不到，菜单就不知道点了外面）。
 * 插件页面用一个 pointer-events: auto 的 iframe 代替：点进 iframe 外壳收不到按下事件，靠 lib/iframe-press.ts 补。
 */

export async function checkDismiss({ chromium, startServer, size }) {
  if (size.id !== "wide") return { lines: [], failed: 0 };
  const server = startServer();
  const browser = await chromium.launch({ headless: true });
  const lines = [];
  let failed = 0;
  const step = (what, ok, actual) => {
    if (!ok) failed++;
    lines.push(`WEB ${size.name} [点外面关] ${what}=${ok ? "通过" : "没过"}${actual === undefined ? "" : `（${actual}）`}`);
  };
  try {
    const context = await browser.newContext({
      viewport: { width: size.width, height: size.height },
      locale: "zh-CN",
      colorScheme: "dark",
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));
    const url = await server.url;
    await page.goto(url.replace("/#", "/?shell=desktop#"));
    await page.locator("[data-owner-menu-trigger]").waitFor({ timeout: 8000 });

    // 开一个对话：有侧栏对话行、有输入框底下的下拉
    const project = page.locator("section[aria-label] >> text=deskmate-headless").first();
    await project.hover();
    await page.locator('button[aria-label^="在「"][aria-label$="中新建对话"]').first().click({ force: true });
    const codex = page.locator('[role="menuitem"]').filter({ hasText: "Codex" }).first();
    if (await codex.count()) await codex.click();
    await page.locator("[data-composer] textarea").waitFor({ timeout: 8000 });
    await page.waitForTimeout(600);

    // 一块「插件页面」：盖在对话区右下，自己接鼠标
    await page.evaluate(() => {
      const f = document.createElement("iframe");
      f.id = "dismiss-probe";
      f.srcdoc = "<body style='margin:0;height:100vh'>plugin</body>";
      Object.assign(f.style, {
        position: "fixed",
        right: "24px",
        bottom: "140px",
        width: "220px",
        height: "120px",
        zIndex: "5",
        pointerEvents: "auto",
        border: "0",
      });
      document.body.append(f);
    });
    await page.waitForTimeout(300);
    const frameBox = await page.locator("#dismiss-probe").boundingBox();
    const chatBox = await page.locator("[data-chat-feed]").first().boundingBox();
    // 侧栏点「项目」那个小标题：点了不跳转，也不在从左下往上弹的账户菜单底下
    const labelBox = await page.locator("[data-menu-pane]").getByText("项目", { exact: true }).first().boundingBox();
    const barBox = await page.locator(".dm-topbar").first().boundingBox();
    const spots = {
      对话区: [chatBox.x + chatBox.width / 2, chatBox.y + 40],
      侧栏: [labelBox.x + labelBox.width / 2, labelBox.y + labelBox.height / 2],
      顶栏空白: [barBox.x + barBox.width / 2, barBox.y + barBox.height / 2],
      插件页面: [frameBox.x + frameBox.width / 2, frameBox.y + frameBox.height / 2],
    };

    const popups = () => page.locator('[role="menu"], [role="listbox"]').count();
    const openers = {
      账户菜单: () => page.locator("[data-owner-menu-trigger]").click(),
      对话右键菜单: () => page.locator("[data-menu-pane] [data-chat-session]").first().click({ button: "right" }),
      模型下拉: () => page.locator('[data-composer] [data-slot="dropdown-menu-trigger"]').first().click(),
    };
    for (const [name, open] of Object.entries(openers)) {
      for (const [where, [x, y]] of Object.entries(spots)) {
        await open().catch(() => {});
        await page.waitForTimeout(250);
        const before = await popups();
        let region = "";
        if (where === "对话区") {
          region = await page.evaluate(() => {
            const bar = document.querySelector(".dm-topbar");
            return bar ? getComputedStyle(bar).getPropertyValue("-webkit-app-region") : "none";
          });
        }
        await page.mouse.click(x, y);
        await page.waitForTimeout(350);
        const after = await popups();
        step(`${name}开着点${where}会关`, before > 0 && after === 0, `开 ${before} → ${after}`);
        if (where === "对话区") step(`${name}开着时顶栏不是拖动区`, region === "no-drag", region);
        if (after) await page.keyboard.press("Escape");
      }
    }
    step("页面没有报错", errors.length === 0, errors.join(" | "));
  } finally {
    await browser.close();
    server.stop();
  }
  return { lines, failed };
}
