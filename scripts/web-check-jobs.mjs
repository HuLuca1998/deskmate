/**
 * 「外部派遣」页的无头自查（adr-036，DESKMATE_SEED=team，假 agent）：
 * 先经接口发一个管理者连接、经真的 MCP 网关以管理者身份派四路（在干、等权限、交了报告、排队），再在页面里：
 * 1. 连接、活单、名额三块都在，不出横向滚动（深浅双主题截图）；
 * 2. 主人替管理者答等着的权限请求，那条请求就收掉；
 * 3. 展开交了报告的那一路看三栏；
 * 4. 马上停在干的那一路，状态变成被停了；
 * 5. 新发一个连接，弹窗里给出贴进 Claude Code 的命令（截图）。
 */
import path from "node:path";

export async function checkJobs({ chromium, startServer, size, out }) {
  const server = startServer({ DESKMATE_SEED: "team" });
  const browser = await chromium.launch({ headless: true });
  const lines = [];
  let failed = 0;
  const step = (what, ok, actual) => {
    if (!ok) failed++;
    lines.push(`WEB ${size.name} [外部派遣] ${what}=${ok ? "通过" : "没过"}${actual === undefined ? "" : `（${actual}）`}`);
  };
  try {
    const url = await server.url;
    const origin = new URL(url).origin;
    const token = new URL(url.replace("/#", "/?")).searchParams.get("token") ?? url.split("token=")[1];
    const api = async (method, p, body) => {
      const res = await fetch(`${origin}${p}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return (await res.json()).data;
    };
    const listed = await api("GET", "/api/v1/projects/listProjects");
    const projects = Array.isArray(listed) ? listed : (listed?.projects ?? []);
    const manager = await api("POST", "/api/v1/jobs/createManager", {
      projectId: projects[0]?.id,
      ceiling: "auto",
      label: "Claude Code",
    });
    const mtoken = /"DESKMATE_MCP_TOKEN":"([^"]+)"/.exec(manager.connect)?.[1];
    const mcp = async (name, args) => {
      const res = await fetch(`${origin}/mcp/${mtoken}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      });
      const text = await res.text();
      const raw = text.includes("data:") ? text.split("data:").at(-1) : text;
      return JSON.parse(JSON.parse(raw).result.content[0].text);
    };
    await mcp("jobs__role_new", { name: "Careful fixer", agent: "codex", description: "Reproduces first, keeps changes small." });
    const settings = (await api("GET", "/api/v1/jobs/getState")).settings;
    await api("PUT", "/api/v1/jobs/saveSettings", { ...settings, total: 2 });
    const role = "careful-fixer";
    const report = JSON.stringify({ summary: "Fixed greet to read NAME; added two tests.", items: [{ criterion: "greet reads NAME", status: "done", evidence: "README.md" }, { criterion: "tests pass", status: "done" }], for_lead: ["Decide whether to keep the old default"] });
    await mcp("jobs__start", { role, label: "greet-env", task: `tool task__report ${report}`, workspace: "shared" });
    // 先等这一路交完，再派两路占满名额，第四路排队
    await new Promise((r) => setTimeout(r, 1500));
    await mcp("jobs__start", { role, label: "build-all", task: "busy 600", workspace: "shared" });
    await mcp("jobs__start", { role, label: "clean-dist", task: "perm", workspace: "shared" });
    await mcp("jobs__start", { role, label: "lint-fix", task: "busy 5", workspace: "shared" });
    await new Promise((r) => setTimeout(r, 1500));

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
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await page.goto(size.shell ? url.replace("/#", `/?shell=${size.shell}#`) : url);
    await page.locator("[data-menu-pane]").waitFor({ timeout: 8000 });
    await settle();
    await page.locator("[data-menu-pane] >> text=子代理").first().click();
    await page.locator("[data-roles-panel]").waitFor({ timeout: 8000 });
    await page.locator('[data-roles-tab="jobs"]').click();
    await page.locator("[data-roles-jobs]").waitFor({ timeout: 5000 });
    await settle();

    // 1. 三块都在
    const managers = await page.locator("[data-manager]").count();
    const jobs = await page.locator("[data-job]").count();
    const queued = await page.locator('[data-job="lint-fix"] >> text=在等').count();
    step("连接、活单都列出来", managers === 1 && jobs === 4, `${managers} 个连接，${jobs} 路`);
    step("排队的那一路说在等什么", queued === 1);
    step("名额表单在", (await page.locator("[data-job-settings]").count()) === 1);
    step("外部派遣页不出横向滚动", (await overflow()) <= 0, `多出 ${await overflow()}px`);
    await shot("jobs-dark");
    await page.emulateMedia({ colorScheme: "light" });
    await settle();
    await shot("jobs-light");
    await page.emulateMedia({ colorScheme: "dark" });
    await settle();

    // 2. 替管理者答等着的权限请求
    const ask = page.locator('[data-job="clean-dist"] [data-ask]');
    // 机器忙的时候假 agent 的请求会晚到：等它出现，不按固定的时间点数
    await ask.first().waitFor({ timeout: 10_000 }).catch(() => {});
    const hadAsk = (await ask.count()) === 1;
    if (hadAsk) {
      await page.locator('[data-job="clean-dist"] [data-ask-option="2"]').click();
      await page.waitForTimeout(1200);
    }
    step("主人替管理者答了，请求收掉", hadAsk && (await ask.count()) === 0, hadAsk ? undefined : "没看到请求");

    // 3. 展开交了报告的那一路
    await page.locator('[data-job="greet-env"] button[aria-expanded]').click();
    const detail = page.locator("[data-job-detail]");
    await detail.waitFor({ timeout: 5000 }).catch(() => {});
    // 报告同样可能晚到：详情跟着推送重取，等到看见报告里的那一条为止
    await page
      .waitForFunction(() => /greet reads NAME/.test(document.querySelector("[data-job-detail]")?.textContent ?? ""), null, {
        timeout: 10_000,
      })
      .catch(() => {});
    const detailText = (await detail.textContent().catch(() => "")) ?? "";
    step("展开看得到它说的和 Deskmate 看见的", /greet reads NAME/.test(detailText), detailText.slice(0, 60));
    if (size.id === "wide") await shot("jobs-detail-dark");

    // 4. 马上停在干的那一路
    await page.locator('[data-job-kill="build-all"]').click();
    // 不能撤销的动作先问一句：在弹出来的确认里点「马上停」才真的停
    await page.getByRole("dialog").getByRole("button", { name: "马上停", exact: true }).click({ timeout: 5000 });
    await page.waitForTimeout(2500);
    const stopped = await page.locator('[data-job="build-all"] >> text=被停了').count();
    step("马上停之后显示被停了", stopped === 1);

    // 5. 新发一个连接
    await page.locator("[data-connect-new]").click();
    await page.locator("[data-connect-dialog]").waitFor({ timeout: 5000 });
    await settle();
    if (size.id === "wide") await shot("jobs-connect-dark");
    await page.locator("[data-connect-submit]").click();
    await page.locator("[data-connect-command]").waitFor({ timeout: 5000 });
    const cmd = (await page.locator("[data-connect-command]").textContent()) ?? "";
    step("发连接后给出 claude mcp add-json 命令", cmd.startsWith("claude mcp add-json deskmate"), cmd.slice(0, 40));
    await shot("jobs-connected-dark");
    step("页面没有报错", errors.length === 0, errors[0]);
    await context.close();
  } catch (err) {
    failed++;
    lines.push(`WEB ${size.name} [外部派遣] 出错=${err instanceof Error ? err.message : String(err)}`);
  } finally {
    await browser.close();
    server.stop();
  }
  return { lines, failed };
}
