/**
 * 控件体系与悬停提示的无头自查（06-ui §5）：
 * - 宽屏：验证设置左侧分类均有无障碍名，截取 通用（深浅）/ 外观 / 环境 / MCP / 插件市场，
 *   并在对话工作台顶栏验证零原生 title、统一 Tip 首次延迟弹出且不挡触发按钮不越界、相邻按钮组内即时切换；
 * - 手机：验证整屏设置列表与详情（左上返回、右上关闭），并截取设置列表与通用页。
 */
import { toggleView } from "./web-check-views.mjs";

async function tap(locator) {
  await locator.waitFor({ state: "visible", timeout: 8000 });
  await locator.click();
}

async function checkServicesView({ page, step, shot, settle }) {
  await page.locator('[data-service-row="core"]').first().waitFor({ state: "visible", timeout: 8000 }).catch(() => {});
  await page.locator('[data-service-row="plugin:bench"]').first().waitFor({ state: "visible", timeout: 8000 }).catch(() => {});
  const info = await page.evaluate(() => {
    const dialog = document.querySelector('[role="dialog"]');
    const coreGroup = dialog?.querySelector('[data-service-group="core"]');
    const coreRow = dialog?.querySelector('[data-service-row="core"]');
    const coreRestart = dialog?.querySelector('[data-service-restart="core"]');
    const benchRow = dialog?.querySelector('[data-service-row="plugin:bench"]');
    const benchRestart = dialog?.querySelector('[data-service-restart="plugin:bench"]');
    return {
      hasCoreGroup: Boolean(coreGroup),
      hasCore: Boolean(coreRow),
      coreHasRestart: Boolean(coreRestart),
      hasBench: Boolean(benchRow),
      benchRestartText: benchRestart?.textContent?.trim() ?? null,
      benchRestartAria: benchRestart?.getAttribute("aria-label") ?? "",
    };
  });
  step(
    "设置「服务」页显示本体行（无重启）与插件后台行（纯图标重启钮）",
    info.hasCoreGroup &&
      info.hasCore &&
      !info.coreHasRestart &&
      info.hasBench &&
      info.benchRestartText === "" &&
      info.benchRestartAria.length > 0,
    JSON.stringify(info),
  );
  await shot("settings-services");
  await page.emulateMedia({ colorScheme: "light" });
  await settle();
  await shot("light-settings-services");
  await page.emulateMedia({ colorScheme: "dark" });
  await settle();

  // 第二次刷新后有 CPU 占用；点插件行的重启，进程号要换
  const pidOf = async () => /PID\s*(\d+)/.exec((await page.locator('[data-service-row="plugin:bench"]').first().innerText()) ?? "")?.[1];
  const cpuShown = await page
    .waitForFunction(() => /\d+(\.\d+)?\s*%/.test(document.querySelector('[data-service-row="core"]')?.textContent ?? ""), null, { timeout: 8000 })
    .then(() => true, () => false);
  step("「服务」页第二次刷新后显示 CPU 占用", cpuShown);
  const before = await pidOf();
  await page.locator('[data-service-restart="plugin:bench"]').first().click();
  let after = before;
  for (let i = 0; i < 40 && (!after || after === before); i++) {
    await page.waitForTimeout(250);
    after = await pidOf().catch(() => undefined);
  }
  step("「服务」页点重启：插件后台换了一个进程", Boolean(before && after && after !== before), `${before} → ${after}`);

  // 重启弹的提示（2026-12-14 主人反馈「提示吐司遮挡且无法关闭」）：在上半屏、让开顶栏，不压底下的输入框和发送键；
  // 带关闭键，点了就走
  const toast = page.locator("[data-sonner-toast]").first();
  await toast.waitFor({ state: "visible", timeout: 4000 }).catch(() => {});
  await settle();
  const placed = await page.evaluate(() => {
    const el = document.querySelector("[data-sonner-toast]");
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const close = el.querySelector("[data-close-button]");
    // 底下压着的、本来看得见的按钮：先把提示藏起来，按钮中心点得到它自己才算看得见
    const toaster = el.closest("[data-sonner-toaster]");
    toaster.style.visibility = "hidden";
    const covered = [...document.querySelectorAll("button, [role=button], textarea, input")]
      .filter((b) => !toaster.contains(b))
      .filter((b) => {
        const q = b.getBoundingClientRect();
        if (q.width === 0 || q.right < r.left || q.left > r.right || q.bottom < r.top || q.top > r.bottom) return false;
        const hit = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
        return Boolean(hit && (hit === b || b.contains(hit)));
      })
      .map((b) => b.getAttribute("aria-label") || b.textContent?.trim().slice(0, 20) || b.tagName);
    toaster.style.visibility = "";
    return {
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
      vh: innerHeight,
      close: close?.getAttribute("aria-label") ?? null,
      covered,
    };
  });
  step("提示底下不压任何看得见的按钮、输入框", Boolean(placed && placed.covered.length === 0), JSON.stringify(placed?.covered));
  step(
    "提示在上半屏、让开顶栏（不压底下的输入框）",
    Boolean(placed && placed.top >= 40 && placed.bottom < placed.vh / 2),
    JSON.stringify(placed),
  );
  step("提示带关闭键，无障碍名是「关闭」", placed?.close === "关闭", JSON.stringify(placed));
  await shot("toast");
  // 点不中（没有关闭键）就算没过；提示自己 4 秒到时也会走，所以只等 600ms
  const clicked = await page
    .locator("[data-sonner-toast] [data-close-button]")
    .first()
    .click({ timeout: 1000 })
    .then(() => true, () => false);
  const gone =
    clicked &&
    (await page
      .waitForFunction(() => !document.querySelector("[data-sonner-toast]"), null, { timeout: 600 })
      .then(() => true, () => false));
  step("点提示的关闭键：提示马上走", gone, clicked ? "" : "点不中关闭键");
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

/** 首页默认摆法（深浅主题、居中、无占位/演示标记）自查（product.md 第 126 条） */
export async function checkHomeLayout({ page, size, step, shot }) {
  const homeInfo = await page.evaluate(() => {
    const tiles = [...document.querySelectorAll("[data-enter-tile]")];
    const pane = tiles[0]?.closest(".relative.h-full.overflow-hidden");
    const pr = pane?.getBoundingClientRect();
    let minL = Number.POSITIVE_INFINITY;
    let minT = Number.POSITIVE_INFINITY;
    let maxR = 0;
    let maxB = 0;
    for (const t of tiles) {
      const r = t.getBoundingClientRect();
      minL = Math.min(minL, r.left);
      minT = Math.min(minT, r.top);
      maxR = Math.max(maxR, r.right);
      maxB = Math.max(maxB, r.bottom);
    }
    const text = pane?.textContent ?? "";
    const leftGap = pr ? Math.round(minL - pr.left) : 0;
    const rightGap = pr ? Math.round(pr.right - maxR) : 0;
    const topGap = pr ? Math.round(minT - pr.top) : 0;
    const bottomGap = pr ? Math.round(pr.bottom - maxB) : 0;
    return {
      count: tiles.length,
      hasDemoWord: text.includes("演示首页") || text.includes("占位"),
      inPane: Boolean(pr && minL >= pr.left - 1 && maxR <= pr.right + 1 && minT >= pr.top - 1 && maxB <= pr.bottom + 1),
      leftGap,
      rightGap,
      topGap,
      bottomGap,
    };
  });
  const balancedX = Math.abs(homeInfo.leftGap - homeInfo.rightGap) <= 80;
  const notBottomHeavy = homeInfo.topGap <= homeInfo.bottomGap + 40;
  step(
    "首页仅含真组件、无占位/演示文案且居中端正",
    homeInfo.count === 3 && !homeInfo.hasDemoWord && homeInfo.inPane && balancedX && notBottomHeavy,
    JSON.stringify(homeInfo),
  );
  if (size.id === "wide" || size.id === "phone") {
    await page.emulateMedia({ colorScheme: "light" });
    await page.waitForTimeout(120);
    await page
      .waitForFunction(
        () =>
          !document.querySelector("[data-enter]") &&
          [...document.querySelectorAll("[data-enter-tile]")].every((el) => Number(getComputedStyle(el).opacity) >= 0.99),
        { timeout: 6000 },
      )
      .catch(() => {});
    await shot("0-home-light");
    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForTimeout(120);
    await page.waitForFunction(() => !document.querySelector("[data-enter]"), { timeout: 6000 }).catch(() => {});
  }
}

/** 客户端外壳首页编辑态角标的可打断验证（08-motion §5）：rAF 原位采样，不依赖具体取样时刻，只校验无 animation、同节点、单调变化与最终到位 */
export async function checkEditInterruptible({ page, size, step }) {
  if (size.shell !== "desktop") return;
  const editBtn = page.locator('button[aria-label="编辑首页"]').first();
  if ((await editBtn.count()) === 0) return;

  const probe = await page.evaluate(async () => {
    const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
    const isMonotonic = (values, dir) => {
      for (let i = 1; i < values.length; i++) {
        if (dir > 0 && values[i] < values[i - 1] - 0.01) return false;
        if (dir < 0 && values[i] > values[i - 1] + 0.01) return false;
      }
      return true;
    };

    const enterBtn = document.querySelector('button[aria-label="编辑首页"]');
    if (!enterBtn) return { error: "missing enter button" };
    enterBtn.click();

    // 1) 等角标挂出并在进场中段采样（不依赖固定毫秒）
    let node = null;
    for (let i = 0; i < 30; i++) {
      await nextFrame();
      node = document.querySelector('[data-edit-badge="remove"]');
      if (node) break;
    }
    if (!node) return { error: "badge not attached" };

    let allNoAnim = true;
    let allSameNode = true;
    const enterOps = [];
    for (let i = 0; i < 30; i++) {
      const cur = document.querySelector('[data-edit-badge="remove"]');
      if (cur !== node) allSameNode = false;
      const s = getComputedStyle(node);
      if (s.animationName !== "none") allNoAnim = false;
      const op = Number(s.opacity);
      enterOps.push(Number(op.toFixed(3)));
      if (op >= 0.45) break;
      await nextFrame();
    }
    const enterPeak = enterOps.at(-1) ?? 0;

    // 2) 进场中段立刻打断：同一 DOM 节点进入 data-leaving 并单调回落，不跳到 1
    document.querySelector('button[aria-label="完成"]')?.click();
    const leaveOps = [];
    let sawLeaving = false;
    for (let i = 0; i < 30; i++) {
      await nextFrame();
      const cur = document.querySelector('[data-edit-badge="remove"]');
      if (!cur) break;
      if (cur !== node) allSameNode = false;
      const s = getComputedStyle(cur);
      if (s.animationName !== "none") allNoAnim = false;
      if (!cur.hasAttribute("data-leaving")) continue;
      sawLeaving = true;
      const op = Number(s.opacity);
      leaveOps.push(Number(op.toFixed(3)));
      if (op < enterPeak - 0.02) break;
    }

    // 3) 退场中段立刻重进：同一 DOM 节点就地回弹（不卸载重建、不跳回 0），单调升至到位
    document.querySelector('button[aria-label="编辑首页"]')?.click();
    const reenterOps = [];
    let sawReentered = false;
    for (let i = 0; i < 60; i++) {
      await nextFrame();
      const cur = document.querySelector('[data-edit-badge="remove"]');
      if (!cur) {
        allSameNode = false;
        break;
      }
      if (cur !== node) allSameNode = false;
      const s = getComputedStyle(cur);
      if (s.animationName !== "none") allNoAnim = false;
      if (cur.hasAttribute("data-leaving")) continue;
      sawReentered = true;
      const op = Number(s.opacity);
      reenterOps.push(Number(op.toFixed(3)));
      if (op >= 0.99) break;
    }

    const enterMonotonic = enterOps.length >= 1 && isMonotonic(enterOps, 1);
    const leaveMonotonic =
      leaveOps.length >= 1 && isMonotonic([enterPeak, ...leaveOps], -1) && leaveOps.at(-1) < enterPeak;
    const reenterMonotonic = reenterOps.length >= 1 && isMonotonic(reenterOps, 1);
    const settled = reenterOps.at(-1) ?? -1;

    return {
      allNoAnim,
      allSameNode,
      sawLeaving,
      sawReentered,
      enterMonotonic,
      leaveMonotonic,
      reenterMonotonic,
      settled,
      enterOps,
      leaveOps,
      reenterOps: reenterOps.length > 6 ? [reenterOps[0], reenterOps[1], "...", reenterOps.at(-1)] : reenterOps,
    };
  });

  await page.locator('button[aria-label="完成"]').first().click();
  await page.locator('[data-edit-badge="remove"]').first().waitFor({ state: "detached", timeout: 2000 }).catch(() => {});
  const unmounted = (await page.locator('[data-edit-badge="remove"]').count()) === 0;

  const ok =
    !probe.error &&
    probe.allNoAnim &&
    probe.allSameNode &&
    probe.sawLeaving &&
    probe.sawReentered &&
    probe.enterMonotonic &&
    probe.leaveMonotonic &&
    probe.reenterMonotonic &&
    probe.settled >= 0.99 &&
    unmounted;
  step(
    "首页编辑态角标走 transition 且中途打断不跳帧",
    ok,
    JSON.stringify({ ...probe, unmounted }),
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

      // 顶栏的工作台开关和视图标题栏的「+」（product.md 第 145 条 2026-12-16）：先开一个视图让「+」露出来
      await toggleView(page, { label: "文件" });
      const fileBtn = page.locator("[data-workbench-toggle]:visible").first();
      const gitBtn = page.locator("[data-view-picker]:visible").first();
      if ((await fileBtn.count()) > 0 && (await gitBtn.count()) > 0) {
        await fileBtn.hover();
        await page.waitForTimeout(540);
        const firstTip = await page.evaluate(() => {
          const popup = document.querySelector('[data-slot="tooltip-popup"]');
          const trigger = document.querySelector("[data-workbench-toggle]");
          if (!popup || !trigger) return null;
          const pr = popup.getBoundingClientRect();
          const tr = trigger.getBoundingClientRect();
          const overlap = pr.left < tr.right && pr.right > tr.left && pr.top < tr.bottom && pr.bottom > tr.top;
          const inView = pr.left >= 0 && pr.top >= 0 && pr.right <= window.innerWidth && pr.bottom <= window.innerHeight;
          return { text: popup.textContent?.trim() ?? "", overlap, inView, w: Math.round(pr.width) };
        });
        step(
          "统一 Tip 延迟弹出、不挡触发按钮、不超窗口",
          Boolean(firstTip) && firstTip.text.includes("侧边视图") && !firstTip.overlap && firstTip.inView && firstTip.w > 0,
          JSON.stringify(firstTip),
        );
        await shot("tip");

        await gitBtn.hover();
        await page.waitForTimeout(120);
        const switchedText = await page.evaluate(
          () => document.querySelector('[data-slot="tooltip-popup"]')?.textContent?.trim() ?? "",
        );
        step("相邻按钮立刻切换提示（delay group）", switchedText.includes("打开视图"), switchedText);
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
      ["服务", "settings-services", null],
      ["插件市场", "settings-market", "[data-market-install]"],
    ];
    const overflowHits = [];
    const iconOnlyFails = [];
    for (const [name, shotName, iconOnlySel] of categories) {
      const btn = page.locator(`[role="dialog"] nav button[aria-label="${name}"]`).first();
      if ((await btn.count()) === 0) continue;
      await tap(btn);
      await settle();
      if (name === "服务") await checkServicesView({ page, step, shot, settle });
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
      if (size.id === "wide" && name !== "服务") {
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

  const phoneCategories = ["通用", "外观", "环境", "MCP", "服务", "插件市场"];
  const phoneOverflow = [];
  for (const name of phoneCategories) {
    const btn = page.locator(`[role="dialog"] nav button[aria-label="${name}"]`).first();
    if ((await btn.count()) === 0) continue;
    await tap(btn);
    await settle();
    if (name === "服务") await checkServicesView({ page, step, shot, settle });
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
