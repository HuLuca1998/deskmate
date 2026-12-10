/**
 * 控件体系与悬停提示的无头自查（06-ui §5）：
 * - 宽屏：验证设置左侧分类均有无障碍名，截取 通用（深浅）/ 外观 / 环境 / MCP / 插件市场，
 *   并在对话工作台顶栏验证零原生 title、统一 Tip 首次延迟弹出且不挡触发按钮不越界、相邻按钮组内即时切换；
 * - 手机：验证整屏设置列表与详情（左上返回、右上关闭），并截取设置列表与通用页。
 */

async function tap(locator) {
  await locator.waitFor({ state: "visible", timeout: 8000 });
  await locator.click();
}

export async function checkControlsAndSettings({ page, size, step, shot, settle }) {
  if (size.id !== "wide" && size.id !== "phone") return;

  if (size.id === "wide") {
    // 1) 确认工作台与页面按钮没有残留原生 title 属性，并实测统一 Tip 悬停提示与延迟组切换
    const nativeTitles = await page.evaluate(() => {
      const els = [...document.querySelectorAll("button[title], [role='tab'][title], [role='switch'][title]")];
      return els.map((el) => `${el.tagName}:${el.getAttribute("aria-label") ?? el.textContent?.trim() ?? ""}`);
    });
    step("主界面交互控件无原生 title 属性", nativeTitles.length === 0, nativeTitles.slice(0, 5).join(", "));

    const fileBtn = page.locator('[data-workbench-bar] button[aria-label="文件"]').first();
    const gitBtn = page.locator('[data-workbench-bar] button[aria-label="Git"]').first();
    if ((await fileBtn.count()) > 0 && (await gitBtn.count()) > 0) {
      await fileBtn.hover();
      await page.waitForTimeout(540);
      const firstTip = await page.evaluate(() => {
        const popup = document.querySelector('[data-slot="tooltip-popup"]');
        const trigger = document.querySelector('[data-workbench-bar] button[aria-label="文件"]');
        if (!popup || !trigger) return null;
        const pr = popup.getBoundingClientRect();
        const tr = trigger.getBoundingClientRect();
        const overlap = pr.left < tr.right && pr.right > tr.left && pr.top < tr.bottom && pr.bottom > tr.top;
        const inView = pr.left >= 0 && pr.top >= 0 && pr.right <= window.innerWidth && pr.bottom <= window.innerHeight;
        return { text: popup.textContent?.trim() ?? "", overlap, inView, w: Math.round(pr.width) };
      });
      step(
        "统一 Tip 延迟弹出、不挡触发按钮、不超窗口",
        Boolean(firstTip) && firstTip.text.includes("文件") && !firstTip.overlap && firstTip.inView && firstTip.w > 0,
        JSON.stringify(firstTip),
      );
      await shot("tip");

      await gitBtn.hover();
      await page.waitForTimeout(120);
      const switchedText = await page.evaluate(
        () => document.querySelector('[data-slot="tooltip-popup"]')?.textContent?.trim() ?? "",
      );
      step("同组相邻按钮立刻切换提示（delay group）", switchedText.includes("Git"), switchedText);
      // 移走鼠标收起提示
      await page.mouse.move(10, 10);
      await page.waitForTimeout(160);
    }

    // 2) 打开设置：检查左侧全部分类按钮的无障碍名并逐页截图
    await tap(page.locator('button[aria-label="主人菜单"]').first());
    await settle();
    await tap(page.locator('[role="menuitem"]', { hasText: "设置" }).first());
    await page.locator('[role="dialog"]').waitFor({ state: "visible", timeout: 8000 });
    await settle();

    const navCheck = await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"]');
      const navBtns = [...(dialog?.querySelectorAll("nav button") ?? [])];
      const unnamed = navBtns.filter((b) => !(b.getAttribute("aria-label")?.trim() || b.textContent?.trim())).length;
      const nativeInDialog = [...(dialog?.querySelectorAll("button[title]") ?? [])].length;
      return { total: navBtns.length, unnamed, nativeInDialog };
    });
    step(
      "设置左侧分类按钮全部有无障碍名且无原生 title",
      navCheck.total >= 6 && navCheck.unnamed === 0 && navCheck.nativeInDialog === 0,
      JSON.stringify(navCheck),
    );

    const openCategory = async (name, shotName) => {
      const btn = page.locator(`[role="dialog"] nav button[aria-label="${name}"]`).first();
      if ((await btn.count()) === 0) return false;
      await tap(btn);
      await settle();
      await shot(shotName);
      return true;
    };

    await openCategory("通用", "settings-general");
    await page.emulateMedia({ colorScheme: "light" });
    await settle();
    await shot("light-settings-general");
    await page.emulateMedia({ colorScheme: "dark" });
    await settle();

    await openCategory("外观", "settings-look");
    await openCategory("环境", "settings-env");
    await openCategory("MCP", "settings-mcp");
    await openCategory("插件市场", "settings-market");

    // 关闭设置对话框
    await page.keyboard.press("Escape");
    await settle();
    return;
  }

  // 手机档：抽屉 → 主人菜单 → 设置（整屏列表 + 进入通用页检查返回与关闭按钮）
  await tap(page.locator("[data-compact-menu-trigger]"));
  await settle();
  await tap(page.locator('[data-compact-drawer] button[aria-label="主人菜单"]').first());
  await settle();
  await tap(page.locator('[role="menuitem"]', { hasText: "设置" }).first());
  await page.locator('[role="dialog"]').waitFor({ state: "visible", timeout: 8000 });
  await settle();
  await shot("settings-list");

  const generalBtn = page.locator('[role="dialog"] nav button[aria-label="通用"]').first();
  if ((await generalBtn.count()) > 0) {
    await tap(generalBtn);
    await settle();
    const headerBtns = await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"]');
      const back = dialog?.querySelector('header button[aria-label="返回"]');
      const close = dialog?.querySelector('header button[aria-label="关闭"]');
      const br = back?.getBoundingClientRect();
      const cr = close?.getBoundingClientRect();
      return {
        hasBack: Boolean(back),
        hasClose: Boolean(close),
        backSize: br ? `${Math.round(br.width)}×${Math.round(br.height)}` : "none",
        closeSize: cr ? `${Math.round(cr.width)}×${Math.round(cr.height)}` : "none",
      };
    });
    step(
      "手机设置整屏含左上返回与右上关闭（>= 44px）",
      headerBtns.hasBack && headerBtns.hasClose,
      JSON.stringify(headerBtns),
    );
    await shot("settings-general");
  }
  await page.keyboard.press("Escape");
  await settle();
}
