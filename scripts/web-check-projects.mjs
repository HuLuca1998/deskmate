/**
 * 项目设置的无头自查（product.md 第 147 条、adr-031，DESKMATE_SEED=spaces）：
 * 1. 项目「⋯ → 项目设置」打开：示例项目是 git 仓库，工作区开关默认开、基础分支跟远端的 main；
 * 2. 加一个环境变量：名字自动大写、填了值显示「已设置」，值不出现在页面上任何地方；改的时候值留空不动；
 * 3. 留着的工作区：示例里归档了一个有没提交改动的对话，列出来、写明原因，展开看到会丢的文件；
 *    点删除先问、写字的「删除」才删，删完清单空；
 * 深浅两张截图；宽 / 中 / 客户端三档都跑，中档的项目清单在侧栏的弹出菜单里。
 */
import path from "node:path";

const SECRET = "s3cr3t-value-for-check";

export async function checkProjects({ chromium, startServer, size, out }) {
  const server = startServer({ DESKMATE_SEED: "spaces" });
  const browser = await chromium.launch({ headless: true });
  const lines = [];
  let failed = 0;
  const step = (what, ok, actual) => {
    if (!ok) failed++;
    lines.push(
      `WEB ${size.name} [项目设置] ${what}=${ok ? "通过" : "没过"}${actual === undefined ? "" : `（${actual}）`}`,
    );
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
    const dialog = page.locator("[data-project-settings]");

    const url = await server.url;
    await page.goto(size.shell ? url.replace("/#", `/?shell=${size.shell}#`) : url);
    await page.locator("[data-menu-pane]").waitFor({ timeout: 8000 });
    await settle();

    // ---- 1. 打开项目设置 ----
    const projects = page.locator('[data-menu-pane] button[aria-label="项目"]');
    if (await projects.count()) {
      await projects.first().click();
      await settle();
    }
    const more = page.locator('button[aria-label="更多操作"]').first();
    await more.click({ force: true });
    await page.locator("[data-project-settings-open]").click();
    await dialog.waitFor({ timeout: 8000 });
    await settle();
    const worktreeOn = await page.locator("[data-project-worktree]").getAttribute("aria-checked");
    const base = (await page.locator("[data-project-base]").textContent())?.trim();
    step("项目设置打开，工作区默认开", worktreeOn === "true", `aria-checked=${worktreeOn}`);
    step("基础分支跟远端的 main", base === "main", base);
    const plainNote = ((await dialog.textContent()) ?? "").includes("值以明文存在数据目录");
    step("无头服务没有钥匙串：写明值是明文存的", plainNote);

    // ---- 2. 加环境变量 ----
    await page.locator("[data-project-var-add]").click();
    const form = page.locator("[data-project-var-form]");
    await form.locator('input[aria-label="变量名"]').fill("deploy token");
    const typed = await form.locator('input[aria-label="变量名"]').inputValue();
    step("变量名边打边换成大写下划线", typed === "DEPLOY_TOKEN", typed);
    await form.locator('input[aria-label="用途"]').fill("部署到测试环境用的令牌");
    await form.locator('input[aria-label="值"]').fill(SECRET);
    await form.locator('button[type="submit"]').click();
    const row = page.locator('[data-project-var="DEPLOY_TOKEN"]');
    await row.waitFor({ timeout: 8000 });
    const rowText = (await row.textContent()) ?? "";
    step("存好后显示「已设置」", rowText.includes("已设置"), rowText.slice(0, 60));
    const leaked = await page.evaluate(
      (secret) => document.documentElement.outerHTML.includes(secret),
      SECRET,
    );
    step("值不出现在页面上", !leaked);
    // 改用途、值留空：还是「已设置」
    await row.locator('button[aria-label="编辑 DEPLOY_TOKEN"]').click();
    const valuePh = await form.locator('input[aria-label="值"]').getAttribute("placeholder");
    step("改的时候值的提示是「留空不改」", valuePh?.includes("留空") === true, valuePh);
    await form.locator('input[aria-label="用途"]').fill("部署令牌（测试环境）");
    await form.locator('button[type="submit"]').click();
    await row.waitFor({ timeout: 8000 });
    const after = (await row.textContent()) ?? "";
    step("值留空保存后仍是「已设置」、用途更新", after.includes("已设置") && after.includes("测试环境）"), after.slice(0, 60));

    // ---- 2b. 资源（product.md 第 148 条）：自查插件报了两样，勾一个，关了再开还勾着 ----
    const toggle = dialog.locator('[role="switch"][aria-label="让这个项目使用「orders-db」"]');
    await toggle.waitFor({ timeout: 15_000 });
    step("资源一节列出插件报的资源", (await dialog.locator('[role="switch"][aria-label^="让这个项目使用"]').count()) === 2);
    const before = await toggle.getAttribute("aria-checked");
    await toggle.click();
    await settle();
    step("勾上一个资源", before === "false" && (await toggle.getAttribute("aria-checked")) === "true", `${before}→${await toggle.getAttribute("aria-checked")}`);
    step("计数跟着变", ((await dialog.textContent()) ?? "").includes("已选 1 / 2"));
    await page.keyboard.press("Escape");
    await settle();
    await more.click({ force: true });
    await page.locator("[data-project-settings-open]").click();
    await toggle.waitFor({ timeout: 15_000 });
    step("关了再开还勾着", (await toggle.getAttribute("aria-checked")) === "true");
    await toggle.scrollIntoViewIfNeeded();
    await shot("project-resources-dark");

    // ---- 3. 留着的工作区 ----
    const kept = page.locator("[data-kept-space]");
    await kept.first().waitFor({ timeout: 30_000 });
    const keptText = (await kept.first().textContent()) ?? "";
    step("留着的工作区列出归档对话、写明原因", keptText.includes("Draft release notes") && keptText.includes("有未提交的改动"), keptText.slice(0, 80));
    await kept.first().locator('button[aria-label="看会丢什么"]').click();
    await settle();
    const detail = (await kept.first().textContent()) ?? "";
    step("展开看到会丢的文件", detail.includes("NOTES.md"));
    const overflowX = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth);
    step("对话框不出横向滚动", overflowX <= 0, `多出 ${overflowX}px`);
    await shot("project-settings-dark");
    await page.emulateMedia({ colorScheme: "light" });
    await settle();
    await shot("project-settings-light");
    await page.emulateMedia({ colorScheme: "dark" });

    await kept.first().locator('button[aria-label="删除这个工作区"]').click();
    const confirm = page.locator("[data-kept-delete]");
    step("删除先问、按钮写字", (await confirm.textContent())?.trim() === "删除");
    await confirm.click();
    await page.locator("[data-kept-empty]").waitFor({ timeout: 30_000 });
    step("删完清单空了", (await page.locator("[data-kept-space]").count()) === 0);

    step("没有页面错误", errors.length === 0, errors.join(" | ") || undefined);
  } catch (err) {
    step("流程走完", false, String(err).slice(0, 200));
  } finally {
    await browser.close();
    server.stop();
  }
  return { lines, failed };
}
