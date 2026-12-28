/**
 * 派子 agent 三块界面的无头自查（adr-026，DESKMATE_SEED=team）：
 * 覆盖宽 / 中 / 客户端三档：
 * 1. 子代理菜单：角色列表、新建角色、配置统计、最近调用与主人打分（深浅双主题截图）；
 * 2. 主对话目标：工作台里的目标视图，展示暂停目标与 3 条标准、继续再暂停（深浅双主题截图）；
 * 3. 任务面板：顶上汇总、跨层异常提醒、展开看两层计划与下级、点开子对话看只读底栏与收起的 notice（深浅双主题截图）；
 * 4. 没设目标的对话：目标视图给出设定入口。
 */
import path from "node:path";
import { toggleView as toggleViewShared } from "./web-check-views.mjs";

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
  const act = (loc) => loc.click();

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
    const overflow = () =>
      page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

    const openFromNav = async (label) => {
      await act(page.locator(`[data-menu-pane] >> text=${label}`).first());
      await settle();
    };

    const url = await server.url;
    await page.goto(size.shell ? url.replace("/#", `/?shell=${size.shell}#`) : url);
    await page.locator("[data-menu-pane]").waitFor({ timeout: 8000 });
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
    if (size.id === "wide") {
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

    // 开关对话工作台里的一个视图（product.md 第 145 条 2026-12-16）：走标题栏的「+」或启动清单（scripts/web-check-views.mjs）
    const toggleView = (key) => toggleViewShared(page, { key }, { tap: act, settle });
    /** 再勾掉一次关掉视图 */
    const closeView = (key) => toggleView(key);
    /** 这个对话的视图下拉里有没有这一项 */
    const viewListed = async (key) => {
      await act(page.locator("[data-workbench-toggle]:visible").first());
      await settle();
      const listed = (await page.locator(`[data-view-menu="${key}"]`).count()) > 0;
      await page.keyboard.press("Escape");
      await settle();
      return listed;
    };

    // ---- 2. 主对话目标（工作台里的视图）----
    await openFromNav("Refactor the billing module");
    await page.locator("[data-chat-panel]").waitFor({ timeout: 8000 });
    await settle();

    // ---- 派遣卡片（adr-026 2026-12-15 补记）：对话里的派遣调用画成看得懂的卡片，不是裸 json ----
    const starts = await page.locator('[data-dispatch-card="start"]').count();
    const startStates = await page
      .locator('[data-dispatch-card="start"]')
      .evaluateAll((els) => els.map((e) => e.getAttribute("data-dispatch-status")));
    const waitItems = await page.locator('[data-dispatch-card="wait"] [data-dispatch-item]').count();
    const rateCard = page.locator('[data-dispatch-card="rate"]').first();
    const rateScore = await rateCard.locator("[data-dispatch-score]").count();
    const rateRole = (await rateCard.textContent())?.includes("explorer") ?? false;
    const compactPlan = await page.locator('[data-dispatch-card="report"][data-dispatch-compact]').count();
    step(
      "派遣调用画成卡片：派遣卡跟着下级当前状态、等回的结果逐个列出、评分卡看得出给谁打的分、报计划一行带过",
      starts >= 4 &&
        startStates.includes("done") &&
        startStates.includes("failed") &&
        waitItems >= 1 &&
        rateScore === 1 &&
        rateRole &&
        compactPlan >= 1,
      `派遣 ${starts} 张（${startStates.join("/")}），等回 ${waitItems} 条，评分带分=${rateScore} 带角色=${rateRole}，报计划行 ${compactPlan}`,
    );
    step("对话里没有画成空 json 的派遣调用", (await page.locator('[data-mcp-card="json"]').count()) === 0);
    await page.locator('[data-dispatch-card="wait"]').first().scrollIntoViewIfNeeded();
    await settle();
    await shot("dispatch-cards-dark");
    await page.emulateMedia({ colorScheme: "light" });
    await settle();
    await shot("dispatch-cards-light");
    await page.emulateMedia({ colorScheme: "dark" });
    await settle();

    // 原来贴在对话正文顶上的目标条、任务总览条撤掉了
    step(
      "对话正文顶上不再贴目标条和任务总览条",
      (await page.locator("[data-goal-bar], [data-monitor-strip], [data-chat-goal]").count()) === 0,
    );
    const goalPane = page.locator('[data-workbench-view="deskmate/goal"] [data-goal-pane]');
    const toggles = await page.locator("[data-workbench-toggle]:visible").count();
    const attention = await page.locator("[data-workbench-toggle]:visible").first().getAttribute("data-attention");
    step("顶栏只留一个工作台开关", toggles === 1, `${toggles} 个，目标提醒点 ${attention ?? "无"}`);
    await toggleView("deskmate/goal");
    await goalPane.first().waitFor({ timeout: 8000 });
    await settle();
    const initialGoalStatus = await goalPane.first().getAttribute("data-goal-status");
    const criteriaCount = await goalPane.locator("[data-goal-criterion]").count();
    step(
      "目标视图开在工作台里，展示暂停态与 3 条完成标准",
      initialGoalStatus === "paused" && criteriaCount === 3,
      `status=${initialGoalStatus} criteria=${criteriaCount}`,
    );
    step("目标视图不出横向滚动", (await overflow()) <= 0, `多出 ${await overflow()}px`);
    await shot("dispatch-goal-dark");
    await page.emulateMedia({ colorScheme: "light" });
    await settle();
    await shot("dispatch-goal-light");
    await page.emulateMedia({ colorScheme: "dark" });
    await settle();

    // 继续再暂停目标
    await act(goalPane.locator('[data-goal-action="resume"]').first());
    await settle();
    const afterResume = await goalPane.first().getAttribute("data-goal-status");
    await act(goalPane.locator('[data-goal-action="pause"]').first());
    await settle();
    const afterPause = await goalPane.first().getAttribute("data-goal-status");
    step(
      "目标支持继续与暂停切换",
      afterResume === "active" && afterPause === "paused",
      `${initialGoalStatus} → ${afterResume} → ${afterPause}`,
    );
    await closeView("deskmate/goal");

    // ---- 侧栏：子代理的对话挂在主对话下面缩进，像别的对话一样能拖进分栏（product.md 第 145 条）----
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

    // ---- 3. 任务总览（对话工作台里的视图）与子对话 ----
    // 和文件树、预览一样开在对话的工作台里（product.md 第 145 条 2026-12-16），入口是顶栏的视图开关
    const tasksView = page.locator('[data-workbench-view="deskmate/tasks"]');
    await toggleView("deskmate/tasks");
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
    // 旁边开着视图时输入框变窄：下面那排配置一项都不能被切掉（以前「推理强度」会被停止按钮盖住半截）
    const pills = await page
      .locator("[data-composer-pills]")
      .first()
      .evaluate((row) => {
        const edge = row.getBoundingClientRect().right;
        const last = Math.max(...[...row.querySelectorAll("button")].map((b) => b.getBoundingClientRect().right));
        return { room: Math.round(row.clientWidth), over: Math.round(last - edge), n: row.querySelectorAll("button").length };
      });
    step(
      "输入框变窄时那排配置都露全",
      pills.n >= 3 && pills.over <= 0,
      `${pills.n} 项，可用宽 ${pills.room}px，多出 ${pills.over}px`,
    );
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

    // 点一个下级进程打开它的子对话看全过程（带与主对话一致的输入框 + 顶栏返回上级 + 收起的 notice）
    await act(page.locator("[data-monitor-row]").nth(1));
    await page.locator("[data-chat-subsession]").waitFor({ timeout: 8000 });
    await settle();
    const hasSubComposer = (await page.locator("[data-chat-subsession] textarea").count()) === 1;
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
      "点下级打开可发消息的子对话且 notice 默认收起可展开",
      hasSubComposer && hasNotice && noticeCollapsed && noticeExpanded,
      `subComposer=${hasSubComposer} notice=${hasNotice} ${noticeCollapsed}→${noticeExpanded}`,
    );
    if (size.id === "wide") {
      await shot("dispatch-subchat-dark");
    }

    // 等上级答权限的那个下级：卡是只读的「等上级 agent 答复」，不是主人能点的（以前画成主人的卡，点了报错）；
    // 状态、工具那一行说的也是等上级，侧栏和标题不亮「等你答复」的点
    await act(page.locator('[data-chat-depth]:has-text("perm")').first());
    const routedCard = page.locator("[data-ask-routed]").first();
    await routedCard.waitFor({ timeout: 8000 });
    await settle();
    step(
      "交给上级答的卡是只读的，主人这边没有可点的卡",
      (await routedCard.locator("button").count()) === 0 && (await page.locator("[data-ask-pending]").count()) === 0,
    );
    const leadWaits = await page.getByText("等上级答复").count();
    const leadNods = await page.getByText("等上级点头").count();
    step("状态和工具那一行说的是等上级，不是等你", leadWaits >= 1 && leadNods >= 1, `${leadWaits} / ${leadNods}`);
    if (size.id === "wide") await shot("dispatch-ask-routed");

    const subNoGoal = !(await viewListed("deskmate/goal"));
    step("子对话的工作台不列目标视图（只有主对话有目标）", subNoGoal);

    // 点回到上级对话
    await act(page.locator("[data-subsession-back]:visible").first());
    await settle();
    await settle();
    step(
      "子对话可一键回到上级对话",
      (await page.locator("[data-chat-subsession]:visible").count()) === 0 && (await viewListed("deskmate/goal")),
    );

    // ---- 4. 没设目标、没派过下级的对话：目标视图给设定入口，任务总览给空提示 ----
    await openFromNav("新对话");
    await page.locator("[data-chat-panel]").waitFor({ timeout: 8000 });
    await settle();
    // 点顶栏工作台按钮直接展开视图下拉清单
    await act(page.locator("[data-workbench-toggle]:visible").first());
    await settle();
    const items = await page.locator('[role="menuitemcheckbox"][data-view-menu]').count();
    step("顶栏工作台按钮直接展开视图下拉清单", items >= 3, `${items} 项`);
    if (size.id === "wide") await shot("dispatch-launcher");
    await act(page.locator('[data-view-menu="deskmate/goal"]').first());
    await settle();
    if ((await page.locator('[data-slot="dropdown-menu-content"]').count()) > 0) await page.keyboard.press("Escape");
    const emptyGoal = page.locator('[data-workbench-view="deskmate/goal"] [data-goal-pane][data-goal-status="none"]');
    await emptyGoal.first().waitFor({ timeout: 5000 });
    const hasSet = (await emptyGoal.locator("[data-goal-set]").count()) === 1;
    if (size.id === "wide") await shot("dispatch-goal-empty");
    await closeView("deskmate/goal");
    step("没设目标的对话：目标视图给出设定入口", hasSet);

    // ---- 5. 整棵任务树一键停下（product.md 第 159 条）----
    // 回到主对话，任务总览里有还在干的下级（示例里那个等上级答权限的）：先问一句，写字的「全部停下」才停
    await act(page.locator('[data-chat-depth="0"]:has-text("Refactor")').first());
    await settle();
    // 这个对话的任务总览前面开过、版面是按对话记的：还开着就不再点（再点是关掉）
    if ((await page.locator('[data-workbench-view="deskmate/tasks"]:visible').count()) === 0)
      await toggleView("deskmate/tasks");
    const stopBar = page.locator("[data-monitor-stop-bar]");
    await stopBar.waitFor({ timeout: 5000 });
    await act(stopBar.locator("[data-monitor-stop]"));
    const sure = stopBar.locator("[data-monitor-stop-confirm]");
    await sure.waitFor({ timeout: 3000 });
    step("全部停下先问一句、按钮写字", (await sure.textContent())?.trim() === "全部停下");
    if (size.id === "wide") await shot("dispatch-stop-all-ask");
    await act(sure);
    await stopBar.waitFor({ state: "detached", timeout: 8000 }).catch(() => undefined);
    const stoppedRows = await page.locator('[data-monitor-badge="stopped"]').count();
    step("点了之后在干的下级都停了、标成被停下", (await stopBar.count()) === 0 && stoppedRows >= 1, `${stoppedRows} 个被停下`);

    step("派遣界面巡检零报错", errors.length === 0, errors.join(" | "));
  } catch (err) {
    step("走完派遣界面巡检", false, String(err?.message ?? err).split("\n")[0].slice(0, 200));
  } finally {
    await browser.close();
    server.stop();
  }
  return { lines, failed };
}
