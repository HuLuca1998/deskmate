/**
 * MCP 工具卡片视图的无头自查（docs/adr-028、docs/adr-027 §6.2）：
 * 对话里发「memo」触发假 agent 的三张 MCP 卡（json 树、可撤回回执、markdown），
 * 在宽 / 中 / 手机 / 客户端各档检查标题去前缀、JSON 树折叠、Markdown 渲染、行上直接撤回/恢复、
 * 「看改动」弹窗，以及深浅双主题截图与无横向滚动。
 */
import path from "node:path";

export async function checkMemoViews({ chromium, startServer, size, out }) {
  const server = startServer();
  const browser = await chromium.launch({ headless: true });
  const lines = [];
  let failed = 0;
  const step = (what, ok, actual) => {
    if (!ok) failed++;
    lines.push(
      `WEB ${size.name} [MCP视图] ${what}=${ok ? "通过" : "没过"}${actual === undefined ? "" : `（${actual}）`}`,
    );
  };
  const act = (loc) => (size.touch ? loc.tap() : loc.click());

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
    const settle = () => page.waitForTimeout(380);

    const readyUrl = await server.url;
    await page.goto(size.shell ? readyUrl.replace("/#", `/?shell=${size.shell}#`) : readyUrl);

    if (size.touch) {
      await page.locator("[data-compact-menu-trigger]").waitFor({ timeout: 8000 });
      await act(page.locator("[data-compact-menu-trigger]"));
      await settle();
      await act(page.locator("[data-compact-drawer] >> text=新对话").first());
    } else {
      await page.locator("text=新对话").first().waitFor({ timeout: 8000 });
      await act(page.locator("text=新对话").first());
    }
    await page.locator("[data-chat-panel]").waitFor({ timeout: 8000 });
    await settle();

    // 发「memo」演三张 MCP 卡
    const input = page.locator("[data-chat-panel] textarea").first();
    await input.waitFor({ timeout: 8000 });
    await input.fill("memo");
    await input.press("Enter");

    await page.locator("text=Saved the release checklist to memory.").waitFor({ timeout: 10_000 });
    await settle();

    const jsonCard = page.locator('[data-mcp-card="json"]').first();
    const receiptCard = page.locator('[data-mcp-card="receipt"]').first();
    const mdCard = page.locator('[data-mcp-card="markdown"]').first();
    const allThree =
      (await jsonCard.count()) === 1 && (await receiptCard.count()) === 1 && (await mdCard.count()) === 1;
    step("三张 MCP 卡按种类呈现（json / receipt / markdown）", allThree);

    // 卡片标题去掉原始前缀
    const feedText = await page.locator("[data-chat-feed]").innerText();
    const noRawPrefix = !feedText.includes("deskmate:") && !feedText.includes("memo__");
    step("MCP 卡片标题不显示 deskmate: memo__ 原始名", noRawPrefix, noRawPrefix ? "已去前缀" : feedText.slice(0, 120));

    // 回执行上直接露标题、范围、看改动、撤回按钮（不用点开）
    const receiptText = await receiptCard.innerText();
    const diffBtn = receiptCard.locator("[data-receipt-diff]");
    const undoBtn = receiptCard.locator('[data-receipt-action="undo"]');
    step(
      "回执行直接显示标题、范围和行内按钮",
      receiptText.includes("Saved memory:") &&
        receiptText.includes("This project") &&
        (await diffBtn.isVisible()) &&
        (await undoBtn.isVisible()),
    );

    // 展开 JSON 卡与 Markdown 卡
    await act(jsonCard.locator("button").first());
    await act(mdCard.locator("button").first());
    await settle();

    const treeVisible = await jsonCard.locator("[data-json-tree]").isVisible();
    const toggleCount = await jsonCard.locator("[data-json-toggle]").count();
    step("JSON 卡展开为可折叠树", treeVisible && toggleCount >= 2, `折叠节点 ${toggleCount} 个`);

    // 点一下 JSON 树里的折叠节点验证可折叠
    if (toggleCount >= 2) {
      const subToggle = jsonCard.locator("[data-json-toggle]").nth(1);
      const beforeExpanded = await subToggle.getAttribute("aria-expanded");
      await act(subToggle);
      await page.waitForTimeout(120);
      const afterExpanded = await subToggle.getAttribute("aria-expanded");
      step("JSON 树节点可点击收起/展开", beforeExpanded !== afterExpanded, `${beforeExpanded} → ${afterExpanded}`);
      // 恢复展开方便截图查看
      await act(subToggle);
      await page.waitForTimeout(120);
    }

    const mdHeading = await mdCard.locator("[data-mcp-markdown] h2").count();
    const mdList = await mdCard.locator("[data-mcp-markdown] ul li").count();
    step("Markdown 卡复用正文渲染（标题与列表）", mdHeading >= 1 && mdList >= 2, `h2=${mdHeading} li=${mdList}`);

    await shot("memo-cards-dark");
    await page.emulateMedia({ colorScheme: "light" });
    await settle();
    await shot("memo-cards-light");
    await page.emulateMedia({ colorScheme: "dark" });
    await settle();

    // 点撤回 → 显示「已撤回」且按钮换成恢复
    await act(undoBtn);
    await receiptCard.locator("[data-receipt-undone]").waitFor({ timeout: 6000 });
    await settle();
    const redoBtn = receiptCard.locator('[data-receipt-action="redo"]');
    const undoneBadge = await receiptCard.locator("[data-receipt-undone]").innerText();
    step("点撤回后显示「已撤回」并切换为恢复按钮", undoneBadge.includes("已撤回") && (await redoBtn.isVisible()));
    await shot("memo-undone-dark");

    // 点看改动 → 弹窗列出改动前后（深浅各截一张）
    await act(diffBtn);
    const dialog = page.locator("[data-receipt-diff-dialog]");
    await dialog.waitFor({ timeout: 6000 });
    await settle();
    const dialogBox = await dialog.boundingBox();
    const changeCount = await dialog.locator("[data-receipt-change]").count();
    const inViewport =
      Boolean(dialogBox) &&
      dialogBox.x >= -1 &&
      dialogBox.y >= -1 &&
      dialogBox.x + dialogBox.width <= size.width + 2 &&
      dialogBox.y + dialogBox.height <= size.height + 2;
    step(
      "点「看改动」弹窗列出各项改动且在视口内",
      inViewport && changeCount === 3,
      `改动 ${changeCount} 项，${dialogBox ? `${Math.round(dialogBox.width)}×${Math.round(dialogBox.height)}` : "无"}`,
    );
    await shot("memo-diff-dark");
    await page.emulateMedia({ colorScheme: "light" });
    await settle();
    await shot("memo-diff-light");
    await page.emulateMedia({ colorScheme: "dark" });
    await settle();

    await page.keyboard.press("Escape");
    await settle();
    step("按 Esc 关闭改动弹窗", (await dialog.count()) === 0);

    // 点恢复 → 回到活跃态
    await act(redoBtn);
    await receiptCard.locator('[data-receipt-action="undo"]').waitFor({ timeout: 6000 });
    await settle();
    step("点恢复后回到撤回按钮且去掉「已撤回」", (await receiptCard.locator("[data-receipt-undone]").count()) === 0);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    step("MCP 卡片页不出横向滚动", overflow <= 0, `多出 ${overflow}px`);
    step("页面没有报错", errors.length === 0, errors.join(" | "));
  } catch (err) {
    step("走完全程", false, String(err?.message ?? err).split("\n")[0].slice(0, 200));
  } finally {
    await browser.close();
    server.stop();
  }
  return { lines, failed };
}
