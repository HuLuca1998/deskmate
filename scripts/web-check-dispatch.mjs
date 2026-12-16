/**
 * 派子 agent 三块界面的无头自查（adr-026，DESKMATE_SEED=team）：
 * 覆盖宽 / 中 / 手机 / 客户端四档：
 * 1. 子代理菜单：角色列表、新建角色、配置统计、最近调用与主人打分（深浅双主题截图）；
 * 2. 主对话目标：展示暂停目标与 3 条标准、继续再暂停（深浅双主题截图）；
 * 3. 任务面板：顶上汇总、跨层异常提醒、展开看两层计划与下级、点开子对话看只读底栏与收起的 notice（深浅双主题截图）；
 * 4. 普通无下级无计划对话不占地方（不渲染任务面板）。
 */
import path from "node:path";

export async function checkDispatch({ chromium, startServer, size, out }) {
  const server = startServer({ DESKMATE_SEED: "team" });
  const browser = await chromium.launch({ headless: true });
  const lines = [];
  let failed = 0;
  const step = (what, ok, actual) => {
    if (!ok) failed++;
    lines.push(
      `WEB ${size.name} [派遣界面] ${what}=${ok ? "通过" : "没过"}${actual === undefined ? "" : `（${actual}）`}`,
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
    const settle = () => page.waitForTimeout(400);
    const overflow = () =>
      page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

    const openFromNav = async (label) => {
      if (size.touch) {
        await act(page.locator("[data-compact-menu-trigger]"));
        await settle();
        await act(page.locator(`[data-compact-drawer] >> text=${label}`).first());
      } else {
        await act(page.locator(`[data-menu-pane] >> text=${label}`).first());
      }
      await settle();
    };

    const url = await server.url;
    await page.goto(size.shell ? url.replace("/#", `/?shell=${size.shell}#`) : url);
    if (size.touch) {
      await page.locator("[data-compact-shell]").waitFor({ timeout: 8000 });
    } else {
      await page.locator("[data-menu-pane]").waitFor({ timeout: 8000 });
    }
    await settle();

    // ---- 1. 子代理菜单 ----
    await openFromNav("子代理");
    await page.locator("[data-roles-panel]").waitFor({ timeout: 8000 });
    await settle();
    const initialRoleCount = await page.locator("[data-role-card]").count();
    const hasSeedRoles =
      (await page.locator('[data-role-card="explorer"]').count()) === 1 &&
      (await page.locator('[data-role-card="doc-writer"]').count()) === 1;
    step("子代理菜单打开并展示 4 个预置角色", initialRoleCount === 4 && hasSeedRoles, `共 ${initialRoleCount} 个`);
    step("子代理页不出横向滚动", (await overflow()) <= 0, `多出 ${await overflow()}px`);
    await shot("dispatch-roles-dark");

    await page.emulateMedia({ colorScheme: "light" });
    await settle();
    await shot("dispatch-roles-light");
    await page.emulateMedia({ colorScheme: "dark" });
    await settle();

    // 新建一个角色
    await act(page.locator("[data-roles-new]"));
    await page.locator("[data-role-dialog]").waitFor({ timeout: 5000 });
    await page.locator("[data-role-name]").fill("Test runner");
    await page.locator("[data-role-code]").fill("test-runner");
    await page.locator("[data-role-scene-input]").fill("Run focused test suites");
    await page.locator("[data-role-scene-input]").press("Enter");
    await page.locator("[data-role-intro]").fill("Run tests and summarize failures concisely.");
    await act(page.locator("[data-role-save]"));
    await settle();
    const createdVisible = (await page.locator('[data-role-card="test-runner"]').count()) === 1;
    step("新建角色并出现在列表", createdVisible);

    // 配置统计
    await act(page.locator('[data-roles-tab="configs"]'));
    await page.locator("[data-roles-configs]").waitFor({ timeout: 5000 });
    await settle();
    const configRows = await page.locator("[data-config-row]").count();
    step("配置统计按配置切开展示", configRows >= 2, `${configRows} 行`);
    step("配置统计不出横向滚动", (await overflow()) <= 0, `多出 ${await overflow()}px`);
    if (size.id === "wide" || size.id === "phone") {
      await shot("dispatch-configs-dark");
      await page.emulateMedia({ colorScheme: "light" });
      await settle();
      await shot("dispatch-configs-light");
      await page.emulateMedia({ colorScheme: "dark" });
      await settle();
    }

    // 最近调用与主人打分
    await act(page.locator('[data-roles-tab="calls"]'));
    await page.locator("[data-roles-calls]").waitFor({ timeout: 5000 });
    await settle();
    const callCount = await page.locator("[data-role-call]").count();
    const firstRateBtn = page.locator("[data-rate-call]").first();
    const rateId = await firstRateBtn.getAttribute("data-rate-call");
    await act(firstRateBtn);
    await page.locator(`[data-rate-input="${rateId}"]`).fill("91");
    await act(page.locator(`[data-rate-submit="${rateId}"]`));
    await settle();
    const ratedOk =
      (await page.locator(`[data-role-call="${rateId}"] [data-owner-score="91"]`).count()) === 1;
    step("最近调用展示并支持主人打分（0–100）", callCount >= 3 && ratedOk, `${callCount} 条调用`);
    if (size.id === "wide") {
      await shot("dispatch-calls-dark");
    }

    // ---- 2. 主对话目标 ----
    await openFromNav("Refactor the billing module");
    await page.locator("[data-chat-panel]").waitFor({ timeout: 8000 });
    await page.locator("[data-goal-bar]").waitFor({ timeout: 8000 });
    await settle();

    const initialGoalStatus = await page.locator("[data-goal-bar]").getAttribute("data-goal-status");
    await act(page.locator("[data-goal-toggle]"));
    await settle();
    const criteriaCount = await page.locator("[data-goal-criterion]").count();
    step(
      "目标栏展示暂停态与 3 条完成标准",
      initialGoalStatus === "paused" && criteriaCount === 3,
      `status=${initialGoalStatus} criteria=${criteriaCount}`,
    );
    await shot("dispatch-goal-dark");
    await page.emulateMedia({ colorScheme: "light" });
    await settle();
    await shot("dispatch-goal-light");
    await page.emulateMedia({ colorScheme: "dark" });
    await settle();

    // 继续再暂停目标
    await act(page.locator('[data-goal-action="resume"]'));
    await settle();
    const afterResume = await page.locator("[data-goal-bar]").getAttribute("data-goal-status");
    await act(page.locator('[data-goal-action="pause"]'));
    await settle();
    const afterPause = await page.locator("[data-goal-bar]").getAttribute("data-goal-status");
    step(
      "目标支持继续与暂停切换",
      afterResume === "active" && afterPause === "paused",
      `${initialGoalStatus} → ${afterResume} → ${afterPause}`,
    );

    // 收起目标，专注任务面板
    await act(page.locator("[data-goal-toggle]"));
    await settle();

    // ---- 侧栏：子代理的对话挂在主对话下面缩进，像别的对话一样能拖进分栏（product.md 第 145 条）----
    if (size.id !== "phone") {
      const nestedRows = page.locator('[data-chat-depth]:not([data-chat-depth="0"])');
      const nestedCount = await nestedRows.count();
      const draggable = await nestedRows.locator('[data-chat-session][draggable="true"]').count();
      // 第一行子代理对话的前一行是主对话（深度 0）：真的挂在上级下面，不是排在别处
      const firstNested = await page.evaluate(() => {
        const rows = [...document.querySelectorAll("[data-chat-depth]")];
        const i = rows.findIndex((r) => r.getAttribute("data-chat-depth") !== "0");
        return i > 0 ? rows[i - 1]?.getAttribute("data-chat-depth") : null;
      });
      step(
        "侧栏里子代理的对话挂在主对话下面缩进、能拖进分栏",
        nestedCount >= 1 && draggable === nestedCount && firstNested === "0",
        `${nestedCount} 行缩进，${draggable} 行可拖，第一行的上一行深度 ${firstNested}`,
      );
      if (size.id === "wide") await shot("dispatch-sidebar-tree");
    }

    // ---- 3. 任务总览（对话工作台里的视图）与子对话 ----
    // 和文件树、预览一样开在对话的工作台里（product.md 第 145 条 2026-12-16），不是单独一页
    const tasksView = page.locator('[data-workbench-view="deskmate/tasks"]');
    await page.locator("[data-monitor-strip]").waitFor({ timeout: 8000 });
    await act(page.locator("[data-monitor-strip]"));
    await tasksView.locator("[data-monitor-row]").first().waitFor({ timeout: 5000 });
    await settle();

    // 先把已完成组展开，好数上全部进程
    const doneToggle0 = tasksView.locator("[data-monitor-done-toggle]");
    if ((await doneToggle0.count()) === 1 && (await doneToggle0.getAttribute("aria-expanded")) === "false") {
      await act(doneToggle0);
      await settle();
    }
    const taskNodeCount = await tasksView.locator("[data-monitor-row]").count();
    const current = await tasksView.locator("[data-monitor-current]").count();
    step(
      "任务总览开在对话工作台里，平铺主对话与下级进程并标出当前对话",
      taskNodeCount >= 2 && current === 1,
      `${taskNodeCount} 个进程行，当前 ${current}`,
    );
    step("任务总览不出横向滚动", (await overflow()) <= 0, `多出 ${await overflow()}px`);
    await shot("dispatch-monitor-dark");
    await page.emulateMedia({ colorScheme: "light" });
    await settle();
    await shot("dispatch-monitor-light");
    await page.emulateMedia({ colorScheme: "dark" });
    await settle();

    // 已完成分组折叠再展开（示例数据里有已完成的下级）
    const doneToggle = page.locator("[data-monitor-done-toggle]").first();
    if ((await doneToggle.count()) === 1) {
      const wasExpanded = await doneToggle.getAttribute("aria-expanded");
      await act(doneToggle);
      await settle();
      const toggledExpanded = await doneToggle.getAttribute("aria-expanded");
      await act(doneToggle);
      await settle();
      step("已完成分组可折叠与展开", wasExpanded !== toggledExpanded, `${wasExpanded} → ${toggledExpanded}`);
    }

    // 点一个下级进程打开它的子对话看全过程（只读底栏 + 收起的 notice）
    await act(page.locator("[data-monitor-row]").nth(1));
    await page.locator("[data-chat-subsession]").waitFor({ timeout: 8000 });
    await settle();
    const hasSubBar = (await page.locator("[data-chat-subsession]").count()) === 1;
    const hasNotice = (await page.locator("[data-chat-notice]").count()) >= 1;
    const noticeCollapsed =
      hasNotice && (await page.locator("[data-chat-notice] button").first().getAttribute("aria-expanded")) === "false";
    if (hasNotice) {
      await act(page.locator("[data-chat-notice] button").first());
      await settle();
    }
    const noticeExpanded =
      hasNotice && (await page.locator("[data-chat-notice] button").first().getAttribute("aria-expanded")) === "true";
    step(
      "点下级打开只读子对话且 notice 默认收起可展开",
      hasSubBar && hasNotice && noticeCollapsed && noticeExpanded,
      `subBar=${hasSubBar} notice=${hasNotice} ${noticeCollapsed}→${noticeExpanded}`,
    );
    if (size.id === "wide" || size.id === "phone") {
      await shot("dispatch-subchat-dark");
    }

    // 点回到上级对话
    await act(page.locator("[data-subsession-back]"));
    await page.locator("[data-goal-bar]").waitFor({ timeout: 8000 });
    await settle();
    step("子对话可一键回到上级对话", (await page.locator("[data-goal-bar]").count()) === 1);

    // ---- 4. 无下级无计划对话不占地方 ----
    await openFromNav("新对话");
    await page.locator("[data-chat-panel]").waitFor({ timeout: 8000 });
    await settle();
    const emptyTaskCount = await page.locator("[data-monitor-strip]").count();
    const hasGoalTrigger = (await page.locator("[data-chat-goal]").count()) === 1;
    step(
      "无计划无下级的对话不展示监视入口且保留目标入口",
      emptyTaskCount === 0 && hasGoalTrigger,
      `monitorStrip=${emptyTaskCount} goalTrigger=${hasGoalTrigger}`,
    );

    step("派遣界面巡检零报错", errors.length === 0, errors.join(" | "));
  } catch (err) {
    step("走完派遣界面巡检", false, String(err?.message ?? err).split("\n")[0].slice(0, 200));
  } finally {
    await browser.close();
    server.stop();
  }
  return { lines, failed };
}
