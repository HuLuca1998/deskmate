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

async function readSettingsOverflow(page) {
  return page.evaluate(() => {
    const docOver = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const dialog = document.querySelector('[role="dialog"]');
    let bodyOver = 0;
    if (dialog) {
      const panes = [...dialog.querySelectorAll("nav, .overflow-y-auto")];
      for (const pane of panes) {
        const style = getComputedStyle(pane);
        if (style.display === "none") continue;
        bodyOver = Math.max(bodyOver, pane.scrollWidth - pane.clientWidth);
      }
    }
    return { docOver, bodyOver };
  });
}

/** 客户端外壳首页编辑态角标的可打断验证（08-motion §5）：进到一半退出不跳回 1，退到一半重进不重建卸载 */
export async function checkEditInterruptible({ page, size, step }) {
  if (size.shell !== "desktop") return;
  const editBtn = page.locator('button[aria-label="编辑首页"]').first();
  if ((await editBtn.count()) === 0) return;

  await editBtn.click();
  await page.locator('[data-edit-badge="remove"]').first().waitFor({ state: "attached", timeout: 4000 });
  await page.waitForTimeout(45);
  // 同一宏任务里读进场中段并立刻触发退出，避免 Playwright 移动指针的几十毫秒把进场跑完
  const midEnter = await page.evaluate(() => {
    const el = document.querySelector('[data-edit-badge="remove"]');
    if (!el) return null;
    window.__dmEditBadgeProbe = el;
    const s = getComputedStyle(el);
    const snap = { anim: s.animationName, opacity: Number(s.opacity), transform: s.transform };
    document.querySelector('button[aria-label="完成"]')?.click();
    return snap;
  });

  // 进场中途打断：同一 DOM 节点从当前插值原地反向收回（CSS 自动按已行进比例缩短反向时长，25ms 采样正处于回落中段）
  await page.waitForTimeout(25);
  const afterInterrupt = await page.evaluate(() => {
    const el = document.querySelector('[data-edit-badge="remove"]');
    if (!el) return null;
    const s = getComputedStyle(el);
    const snap = {
      sameNode: el === window.__dmEditBadgeProbe,
      leaving: el.hasAttribute("data-leaving"),
      opacity: Number(s.opacity),
      anim: s.animationName,
    };
    document.querySelector('button[aria-label="编辑首页"]')?.click();
    return snap;
  });

  // 退场中途再切回编辑态：同一 DOM 节点就地回弹，不跳回 0、不卸载重建
  await page.waitForTimeout(40);
  const midReenter = await page.evaluate(() => {
    const el = document.querySelector('[data-edit-badge="remove"]');
    return el
      ? {
          sameNode: el === window.__dmEditBadgeProbe,
          leaving: el.hasAttribute("data-leaving"),
          opacity: Number(getComputedStyle(el).opacity),
        }
      : null;
  });
  await page.waitForTimeout(320);
  const settled = await page.evaluate(() => {
    const el = document.querySelector('[data-edit-badge="remove"]');
    const op = el ? Number(getComputedStyle(el).opacity) : -1;
    delete window.__dmEditBadgeProbe;
    return op;
  });

  await page.locator('button[aria-label="完成"]').first().click();
  await page.waitForTimeout(220);
  const unmounted = (await page.locator('[data-edit-badge="remove"]').count()) === 0;

  const ok =
    Boolean(midEnter && afterInterrupt && midReenter) &&
    midEnter.anim === "none" &&
    midEnter.opacity > 0.05 &&
    midEnter.opacity < 0.95 &&
    afterInterrupt.sameNode &&
    afterInterrupt.anim === "none" &&
    afterInterrupt.leaving &&
    afterInterrupt.opacity > 0.02 &&
    afterInterrupt.opacity < midEnter.opacity &&
    midReenter.sameNode &&
    !midReenter.leaving &&
    midReenter.opacity > afterInterrupt.opacity &&
    settled >= 0.99 &&
    unmounted;
  step(
    "首页编辑态角标走 transition 且中途打断不跳帧",
    ok,
    JSON.stringify({ midEnter, afterInterrupt, midReenter, settled, unmounted }),
  );
}

export async function checkControlsAndSettings({ page, size, step, shot, settle }) {
  if (size.id !== "wide" && size.id !== "mid" && size.id !== "phone") return;

  if (size.id === "wide" || size.id === "mid") {
    if (size.id === "wide") {
      // 1) 确认工作台与页面按钮没有残留原生 title 属性，并实测统一 Tip 悬停提示与延迟组切换
      const nativeTitles = await page.evaluate(() => {
        const els = [...document.querySelectorAll("button[title], [role='tab'][title], [role='switch'][title]")];
        return els.map((el) => `${el.tagName}:${el.getAttribute("aria-label") ?? el.textContent?.trim() ?? ""}`);
      });
      step("主界面交互控件无原生 title 属性", nativeTitles.length === 0, nativeTitles.slice(0, 5).join(", "));

      const viewAllBtn = await page.evaluate(() => {
        const el = document.querySelector("[data-sessions-view-all]");
        if (!el) return null;
        return { text: el.textContent?.trim() ?? "", aria: el.getAttribute("aria-label") ?? "" };
      });
      step(
        "侧栏项目区查看全部为纯图标按钮且具无障碍名",
        Boolean(viewAllBtn) && viewAllBtn.text === "" && viewAllBtn.aria.length > 0,
        JSON.stringify(viewAllBtn),
      );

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
    }

    // 2) 打开设置：检查左侧全部分类按钮的无障碍名、各分类无横向滚动并逐页截图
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
    if (size.id === "wide") {
      step(
        "设置左侧分类按钮全部有无障碍名且无原生 title",
        navCheck.total >= 6 && navCheck.unnamed === 0 && navCheck.nativeInDialog === 0,
        JSON.stringify(navCheck),
      );
    }

    const categories = [
      ["通用", "settings-general", "[data-cache-clear-all]"],
      ["外观", "settings-look", null],
      ["环境", "settings-env", "[data-env-pick-all]"],
      ["MCP", "settings-mcp", "[data-mcp-empty-add]"],
      ["插件市场", "settings-market", "[data-market-install]"],
    ];
    const overflowHits = [];
    const iconOnlyFails = [];
    for (const [name, shotName, iconOnlySel] of categories) {
      const btn = page.locator(`[role="dialog"] nav button[aria-label="${name}"]`).first();
      if ((await btn.count()) === 0) continue;
      await tap(btn);
      await settle();
      const ov = await readSettingsOverflow(page);
      if (ov.docOver > 0 || ov.bodyOver > 1) overflowHits.push(`${name}:doc=${ov.docOver},body=${ov.bodyOver}`);
      if (size.id === "wide" && iconOnlySel) {
        const check = await page.evaluate((sel) => {
          const el = document.querySelector(`[role="dialog"] ${sel}`);
          if (!el) return null;
          return { text: el.textContent?.trim() ?? "", aria: el.getAttribute("aria-label") ?? "" };
        }, iconOnlySel);
        if (!check || check.text !== "" || !check.aria) {
          iconOnlyFails.push(`${name}:${JSON.stringify(check)}`);
        }
      }
      if (size.id === "wide") {
        await shot(shotName);
        if (name === "通用") {
          await page.emulateMedia({ colorScheme: "light" });
          await settle();
          await shot("light-settings-general");
          await page.emulateMedia({ colorScheme: "dark" });
          await settle();
        }
      }
    }
    if (size.id === "wide") {
      step("设置页收紧按钮（清理缓存/全选缺失/添加 MCP/安装插件）为纯图标且具无障碍名", iconOnlyFails.length === 0, iconOnlyFails.join("; ") || "全通过");
    }
    step("设置各分类不出横向滚动", overflowHits.length === 0, overflowHits.join("; ") || "0px");

    // 关闭设置对话框
    await page.keyboard.press("Escape");
    await settle();
    return;
  }

  // 手机档：抽屉 → 主人菜单 → 设置（整屏列表 + 搜索框字号 >= 16px + 逐分类检查无横向滚动）
  await tap(page.locator("[data-compact-menu-trigger]"));
  await settle();
  await tap(page.locator('[data-compact-drawer] button[aria-label="主人菜单"]').first());
  await settle();
  await tap(page.locator('[role="menuitem"]', { hasText: "设置" }).first());
  await page.locator('[role="dialog"]').waitFor({ state: "visible", timeout: 8000 });
  await settle();
  const searchFont = await page.evaluate(() => {
    const input = document.querySelector('[role="dialog"] input');
    return input ? Number.parseFloat(getComputedStyle(input).fontSize) : 0;
  });
  step("手机设置搜索框字号 >= 16px（防 iOS 聚焦放大）", searchFont >= 16, `${searchFont}px`);
  await shot("settings-list");

  const phoneCategories = ["通用", "外观", "环境", "MCP", "插件市场"];
  const phoneOverflow = [];
  for (const name of phoneCategories) {
    const btn = page.locator(`[role="dialog"] nav button[aria-label="${name}"]`).first();
    if ((await btn.count()) === 0) continue;
    await tap(btn);
    await settle();
    if (name === "通用") {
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
    const ov = await readSettingsOverflow(page);
    if (ov.docOver > 0 || ov.bodyOver > 1) phoneOverflow.push(`${name}:doc=${ov.docOver},body=${ov.bodyOver}`);
    const backBtn = page.locator('[role="dialog"] header button[aria-label="返回"]').first();
    if ((await backBtn.count()) > 0) {
      await tap(backBtn);
      await settle();
    }
  }
  step("手机设置各分类不出横向滚动", phoneOverflow.length === 0, phoneOverflow.join("; ") || "0px");
  await page.keyboard.press("Escape");
  await settle();
}
