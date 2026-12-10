/**
 * 页签右键菜单与置顶的无头自查（product.md 第 122 条）：单独起一轮无头服务，
 * 经接口再建 4 个对话（连预置的共 5 个），逐个点开成页签，然后右键走一遍：
 * 关闭右侧 / 其他、置顶后在最左且变窄、关闭其他不关置顶的、取消置顶、刷新后置顶还在、⌘W 不关置顶的。
 * 手机档没有页签栏，只写一条说明。
 */
import path from "node:path";

/** 从 READY 地址拆出服务地址和令牌 */
function parseReady(rawUrl) {
  const u = new URL(rawUrl);
  return {
    base: `${u.protocol}//${u.host}`,
    token: new URLSearchParams(u.hash.slice(1)).get("token") ?? "",
  };
}

/** 调主人接口，拆信封 */
async function api(server, route, body) {
  const res = await fetch(`${server.base}${route}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      authorization: `Bearer ${server.token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json();
  if (json?.code !== 0) throw new Error(`${route} → ${JSON.stringify(json).slice(0, 160)}`);
  return json.data;
}

/** 外层页签（不含对话面板里工作台的视图页签），从左到右：面板名、是否置顶、宽度 */
const readTabs = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".dm-tab[data-panel-tab]")]
      .filter((el) => el.closest("[data-workbench]") === null)
      .map((el) => {
        const r = el.getBoundingClientRect();
        return {
          id: el.dataset.panelTab,
          pinned: el.dataset.pinned === "true",
          left: Math.round(r.left),
          width: Math.round(r.width),
        };
      })
      .sort((a, b) => a.left - b.left),
  );

export async function checkTabMenu({ chromium, startServer, size, out }) {
  const lines = [];
  let failed = 0;
  const step = (what, ok, actual) => {
    if (!ok) failed++;
    lines.push(
      `WEB ${size.name} [页签菜单] ${what}=${ok ? "通过" : "没过"}${actual === undefined ? "" : `（${actual}）`}`,
    );
  };
  if (size.touch) {
    step("手机档没有页签栏，一次只露一个面板，不适用", true);
    return { lines, failed };
  }
  const server = startServer();
  const browser = await chromium.launch({ headless: true });
  try {
    const url = await server.url;
    const ready = parseReady(url);
    const [project] = await api(ready, "/api/v1/projects/listProjects");
    for (let i = 0; i < 4; i++)
      await api(ready, "/api/v1/sessions/createSession", { projectId: project.id, agent: "codex" });

    const context = await browser.newContext({
      viewport: { width: size.width, height: size.height },
      deviceScaleFactor: 2,
      locale: "zh-CN",
      colorScheme: "dark",
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));
    const settle = () => page.waitForTimeout(350);
    const shot = (name) => page.screenshot({ path: path.join(out, `${size.id}-tabs-${name}.png`) });
    await page.goto(size.shell ? url.replace("/#", `/?shell=${size.shell}#`) : url);

    // 侧栏里 5 个对话逐个点开，各成一个页签
    const rows = page.locator('[data-menu-pane] button:has-text("新对话")');
    await rows.first().waitFor({ timeout: 8000 });
    const count = await rows.count();
    for (let i = 0; i < count; i++) {
      await rows.nth(i).click();
      await settle();
    }
    const chats = async () => (await readTabs(page)).filter((t) => t.id?.startsWith("chat"));
    let tabs = await chats();
    step("5 个对话各开成一个页签", tabs.length === 5, `${tabs.length} 个`);
    if (tabs.length !== 5) return { lines, failed };
    const order = tabs.map((t) => t.id);

    const menuOn = async (id) => {
      await page.locator(`.dm-tab[data-panel-tab="${id}"]`).first().click({ button: "right" });
      await page.locator("[data-tab-context-menu]").waitFor({ timeout: 3000 });
    };
    const choose = async (action) => {
      await page.locator(`[data-tab-menu-action="${action}"]`).click();
      await settle();
    };

    await menuOn(order[2]);
    const items = await page
      .locator("[data-tab-context-menu] [data-tab-menu-action]")
      .evaluateAll((els) => els.map((el) => el.dataset.tabMenuAction));
    step(
      "右键菜单有关闭左侧 / 右侧 / 其他 / 全部和置顶",
      ["close-left", "close-right", "close-others", "close-all", "pin"].every((a) => items.includes(a)),
      items.join("、"),
    );
    await shot("menu");
    await choose("close-right");
    tabs = await chats();
    step("关闭右侧：右边两个没了，剩 3 个", tabs.map((t) => t.id).join() === order.slice(0, 3).join(), `${tabs.length} 个`);

    // 置顶中间那个：排到最左、变窄
    const widthBefore = tabs.find((t) => t.id === order[1])?.width ?? 0;
    await menuOn(order[1]);
    await choose("pin");
    tabs = await chats();
    const pinned = tabs.find((t) => t.id === order[1]);
    step("置顶后排到对话页签的最左", tabs[0]?.id === order[1] && pinned?.pinned === true, tabs.map((t) => t.id === order[1]).join());
    step("置顶的页签只留图标那么窄", (pinned?.width ?? 999) < widthBefore * 0.7, `${widthBefore} → ${pinned?.width}`);
    await shot("pinned");

    // ⌘W 不关置顶的（置顶的页签上也没有叉）
    await page.locator(`.dm-tab[data-panel-tab="${order[1]}"]`).first().click();
    await settle();
    await page.keyboard.press("Meta+w");
    await settle();
    step("⌘W 不关置顶的页签", (await chats()).some((t) => t.id === order[1]));

    await menuOn(order[2]);
    await choose("close-others");
    tabs = await chats();
    step(
      "关闭其他：留下点的那个和置顶的",
      tabs.map((t) => t.id).sort().join() === [order[1], order[2]].sort().join(),
      `${tabs.length} 个`,
    );

    await page.waitForTimeout(700);
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll(".dm-tab[data-panel-tab]").length > 0, null, { timeout: 8000 });
    await page.waitForTimeout(800);
    tabs = await chats();
    step("刷新后置顶还在", tabs.find((t) => t.id === order[1])?.pinned === true, JSON.stringify(tabs.map((t) => t.pinned)));

    await menuOn(order[1]);
    // 置顶和取消置顶是同一项，字不一样
    const label = (await page.locator('[data-tab-menu-action="pin"]').innerText()).trim();
    step("置顶的页签右键是「取消置顶」", label.includes("取消置顶"), label);
    await choose("pin");
    tabs = await chats();
    step("取消置顶后恢复原来的宽度", tabs.every((t) => !t.pinned) && (tabs.find((t) => t.id === order[1])?.width ?? 0) >= widthBefore * 0.7);

    await menuOn(order[1]);
    await choose("close-all");
    tabs = await chats();
    const all = await readTabs(page);
    // 前面「关闭其他」把首页也关了，刷新后首页不再被补回来（product.md 第 127 条），整窗只剩这两个对话：
    // 「关闭全部」按 panel-tabs.ts 的保底规则留下右键的那一个，窗口不会空掉
    step(
      "关闭全部：只剩对话时保底留下右键的那一个",
      tabs.length === 1 && tabs[0].id === order[1] && all.filter((t) => t.id !== "menu").length === 1,
      `对话 ${tabs.length}，全部 ${all.map((t) => t.id).join("、")}`,
    );
    step("页面没有报错", errors.length === 0, errors.join(" | "));
  } catch (err) {
    step("走完全程", false, String(err?.message ?? err).split("\n")[0].slice(0, 200));
  } finally {
    await browser.close();
    server.stop();
  }
  return { lines, failed };
}
