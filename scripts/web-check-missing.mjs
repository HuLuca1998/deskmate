/**
 * 项目的文件夹不在了（被删、挪走、外接盘没挂上）时侧栏怎么标（无头）：
 * 1. 把示例项目的文件夹挪走：那一行换成带叉的文件夹、带「文件夹不在了」的说明，「+」不给点（深浅截图）；
 * 2. 放回原处：标记消掉，「+」又能点。
 * 服务端那一半（清单带 missing、读分支和在访达中显示直说、起进程前直说）在各自的测试里。
 */
import fs from "node:fs";
import path from "node:path";

export async function checkMissingFolder({ chromium, startServer, size, out }) {
  // 先起浏览器再起服务：浏览器起不来（没装）就直接抛，不留下一个没人收的服务
  const browser = await chromium.launch({ headless: true });
  const server = startServer();
  const lines = [];
  let failed = 0;
  const step = (what, ok, actual) => {
    if (!ok) failed++;
    lines.push(`WEB ${size.name} [文件夹不在] ${what}=${ok ? "通过" : "没过"}${actual === undefined ? "" : `（${actual}）`}`);
  };
  let moved;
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
    const url = await server.url;
    const at = new URL(url);
    const token = new URLSearchParams(at.hash.slice(1)).get("token");
    const res = await fetch(`${at.origin}/api/v1/projects/listProjects`, { headers: { Authorization: `Bearer ${token}` } });
    const project = (await res.json()).data[0];
    const open = async () => {
      // 先离开再回来：页面把令牌从地址里拿掉之后，再 goto 同一个地址只差 # 后面，浏览器不会真的重新加载
      await page.goto("about:blank");
      await page.goto(size.shell ? url.replace("/#", `/?shell=${size.shell}#`) : url);
      await page.locator("[data-menu-pane]").waitFor({ timeout: 8000 });
      await page.waitForTimeout(400);
      // 中档的项目清单在侧栏的弹出菜单里
      const projects = page.locator('[data-menu-pane] button[aria-label="项目"]');
      if (await projects.count()) await projects.first().click();
      await page.locator("[data-project-id]").first().waitFor({ timeout: 5000 });
      await page.waitForTimeout(300);
    };
    const row = page.locator(`[data-project-id="${project.id}"]`);
    const plus = row.locator("button").last();

    await open();
    step("文件夹在的时候不标", (await row.getAttribute("data-project-missing")) === null);

    // ---- 1. 挪走 ----
    moved = { from: project.path, to: `${project.path}-away` };
    fs.renameSync(moved.from, moved.to);
    await open();
    step("挪走之后那一行标出来", (await row.getAttribute("data-project-missing")) === "");
    const label = (await row.locator("button").first().getAttribute("aria-label")) ?? "";
    step("说明写的是文件夹不在了、带路径", label.includes("文件夹不在了") && label.includes(project.path), label);
    step("「+」不给点", await plus.isDisabled());
    await row.hover();
    for (const scheme of ["dark", "light"]) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(350);
      await page.screenshot({ path: path.join(out, `${size.id}-project-missing-${scheme}.png`) });
    }

    // ---- 2. 放回原处 ----
    fs.renameSync(moved.to, moved.from);
    moved = undefined;
    await open();
    step("放回原处，标记消掉", (await row.getAttribute("data-project-missing")) === null);
    await row.hover();
    step("「+」又能点", !(await plus.isDisabled()));
    step("没有页面错误", errors.length === 0, errors.join(" | ") || undefined);
  } catch (err) {
    step("走完整套", false, String(err).slice(0, 300));
  } finally {
    if (moved && fs.existsSync(moved.to)) fs.renameSync(moved.to, moved.from);
    await browser.close();
    server.stop();
  }
  return { lines, failed };
}
