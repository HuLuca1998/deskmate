/**
 * 无页签顶栏、侧栏切对话与草稿缓存、拖动区（app-region）与侧栏拖放分栏的无头自查（product.md 第 141 条）：
 * 单独起一轮无头服务，经接口再建 2 个带区分标题的对话（连预置的共 3 个），验证：
 * a) 顶部没有页签那一排（找不到外层 .dv-tab 可见元素），贴顶那一行只写当前对话标题；
 * b) 在侧栏点另一个对话：标题换了、没多出页签；再点回第一个，输入框里的草稿还在；
 * c) 客户端档（?shell=desktop）用 CSSOM 的 app-region 规则 + el.matches 验拖动区：
 *    贴顶空白处、侧栏上方 44px 空白处是 drag；收起侧栏按钮、标题、任何按钮是 no-drag；
 * d) 从侧栏拖一个对话到版面右边缘：多出一栏、两栏各写各的标题；点那一栏的叉，回到一栏；
 *    另验侧栏右键菜单的「在右边分栏打开」与 ⌘W 关多栏。
 * 手机档本来就是单页切换，只写一条说明。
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
async function api(server, route, body, method) {
  const res = await fetch(`${server.base}${route}`, {
    method: method ?? (body === undefined ? "GET" : "POST"),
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

/** 读取外层内容分组的标题与位置（不含菜单组和对话里层工作台） */
const readOuterGroups = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".dv-groupview")]
      .filter((g) => g.closest("[data-workbench]") === null && !g.hasAttribute("data-menu"))
      .map((g) => {
        const r = g.getBoundingClientRect();
        const titleEl = g.querySelector("[data-group-title]");
        const closeEl = g.querySelector(".dm-group-close");
        return {
          panelId: titleEl?.getAttribute("data-group-title") ?? "",
          title: titleEl?.textContent?.trim() ?? "",
          hasClose: Boolean(closeEl && closeEl.getBoundingClientRect().width > 0),
          left: Math.round(r.left),
          top: Math.round(r.top),
          width: Math.round(r.width),
          height: Math.round(r.height),
        };
      })
      .filter((g) => g.width > 0)
      .sort((a, b) => a.left - b.left || a.top - b.top),
  );

/** 外层可见 .dv-tab 数量（不含里层工作台）与溢出下拉按钮数量 */
const countOuterTabs = (page) =>
  page.evaluate(() => {
    const visibleTabs = [...document.querySelectorAll(".dv-tab")].filter((el) => {
      if (el.closest("[data-workbench]") !== null) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).display !== "none";
    });
    const overflows = [...document.querySelectorAll(".dv-tabs-overflow-dropdown-default")].filter(
      (el) => el.closest("[data-workbench]") === null && el.getBoundingClientRect().width > 0,
    );
    return { visibleTabs: visibleTabs.length, overflows: overflows.length };
  });

/**
 * 用 document.styleSheets 里声明了 (-webkit-)app-region 的规则 + el.matches 计算坐标 (x, y) 处的拖动区归属：
 * 普通 Chromium 的 getComputedStyle 读不到 app-region，但 CSSOM 规则完整保留；
 * 按元素自底向上查找最近命中的规则，同元素内 !important 优先、后出现的覆盖先出现的。
 */
const evalAppRegionAtPoints = (page, points) =>
  page.evaluate((pts) => {
    const rules = [];
    let order = 0;
    const visitRules = (list) => {
      for (const rule of list) {
        if (rule instanceof CSSStyleRule) {
          const val =
            rule.style.getPropertyValue("-webkit-app-region").trim() ||
            rule.style.getPropertyValue("app-region").trim();
          const prio =
            rule.style.getPropertyPriority("-webkit-app-region") || rule.style.getPropertyPriority("app-region");
          let region = val;
          let important = prio === "important";
          if (!region) {
            const m = /(?:^|[;{\s])(?:-webkit-)?app-region\s*:\s*(drag|no-drag)(\s*!important)?/i.exec(rule.cssText);
            if (m) {
              region = m[1].toLowerCase();
              important = Boolean(m[2]);
            }
          }
          if (region === "drag" || region === "no-drag") {
            const selectors = rule.selectorText.split(",").map((s) => s.trim()).filter(Boolean);
            for (const selector of selectors) {
              rules.push({ selector, region, important, order: order++ });
            }
          }
        } else if ("cssRules" in rule && rule.cssRules) {
          visitRules(rule.cssRules);
        }
      }
    };
    for (const sheet of document.styleSheets) {
      try {
        visitRules(sheet.cssRules);
      } catch {
        // 跨域样式表跳过
      }
    }

    const matchElement = (el) => {
      let best = null;
      for (const r of rules) {
        try {
          if (!el.matches(r.selector)) continue;
        } catch {
          continue;
        }
        if (
          !best ||
          (r.important && !best.important) ||
          (r.important === best.important && r.order >= best.order)
        ) {
          best = r;
        }
      }
      return best?.region ?? null;
    };

    const resolveAt = (x, y) => {
      const top = document.elementFromPoint(x, y);
      if (!top) return { region: "none", tag: "null", cls: "" };
      let cur = top;
      while (cur && cur.nodeType === 1) {
        const hit = matchElement(cur);
        if (hit) {
          return {
            region: hit,
            tag: top.tagName.toLowerCase(),
            cls: typeof top.className === "string" ? top.className.slice(0, 60) : "",
            matched: cur.tagName.toLowerCase(),
          };
        }
        cur = cur.parentElement;
      }
      return {
        region: "none",
        tag: top.tagName.toLowerCase(),
        cls: typeof top.className === "string" ? top.className.slice(0, 60) : "",
      };
    };

    const out = {};
    for (const [name, x, y] of pts) {
      out[name] = resolveAt(x, y);
    }
    return { ruleCount: rules.length, results: out };
  }, points);

/** 把侧栏某一项拖到右边主区域的右边缘（用真实 HTML5 DragEvent 链触发 dockview 落点预览与 drop） */
async function dragSidebarItemToRightEdge(page, panelId) {
  return page.evaluate(async (pid) => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const source = document.querySelector(`[data-menu-pane] [data-sidebar-panel="${pid}"]`);
    const group = [...document.querySelectorAll(".dv-groupview")].find(
      (g) => g.closest("[data-workbench]") === null && !g.hasAttribute("data-menu") && g.getBoundingClientRect().width > 0,
    );
    const content = group?.querySelector(".dv-content-container");
    if (!source || !content) return { ok: false, reason: "missing source or content" };

    const dt = new DataTransfer();
    const fire = (el, type, x, y) =>
      el?.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y }));

    const sr = source.getBoundingClientRect();
    fire(source, "dragstart", sr.left + 10, sr.top + sr.height / 2);
    await sleep(50);

    const cr = content.getBoundingClientRect();
    const x = cr.right - 24;
    const y = cr.top + cr.height / 2;
    const target = document.elementFromPoint(x, y) ?? content;
    fire(target, "dragenter", x, y);
    await sleep(40);
    fire(target, "dragover", x, y);
    await sleep(60);
    fire(target, "dragover", x, y);
    await sleep(60);

    const overlayVisible = [...document.querySelectorAll(".dv-drop-target-anchor, .dv-drop-target-selection")].some(
      (el) => el.getBoundingClientRect().width > 20,
    );

    fire(target, "drop", x, y);
    await sleep(40);
    fire(source, "dragend", x, y);
    await sleep(300);
    return { ok: true, overlayVisible };
  }, panelId);
}

export async function checkTabMenu({ chromium, startServer, size, out }) {
  const lines = [];
  let failed = 0;
  const step = (what, ok, actual) => {
    if (!ok) failed++;
    lines.push(
      `WEB ${size.name} [无页签顶栏] ${what}=${ok ? "通过" : "没过"}${actual === undefined ? "" : `（${actual}）`}`,
    );
  };
  if (size.touch) {
    step("手机档本来就是单页切换，不适用桌面分栏与拖动区", true);
    return { lines, failed };
  }
  const server = startServer();
  const browser = await chromium.launch({ headless: true });
  try {
    const url = await server.url;
    const ready = parseReady(url);
    const [project] = await api(ready, "/api/v1/projects/listProjects");
    const s1 = await api(ready, "/api/v1/sessions/createSession", { projectId: project.id, agent: "codex" });
    await api(ready, "/api/v1/sessions/updateSession", { id: s1.id, title: "对话甲" }, "PUT");
    const s2 = await api(ready, "/api/v1/sessions/createSession", { projectId: project.id, agent: "codex" });
    await api(ready, "/api/v1/sessions/updateSession", { id: s2.id, title: "对话乙" }, "PUT");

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
    const shot = (name) => page.screenshot({ path: path.join(out, `${size.id}-notabs-${name}.png`) });
    await page.goto(size.shell ? url.replace("/#", `/?shell=${size.shell}#`) : url);

    const row1 = page.locator(`[data-menu-pane] [data-chat-session="${s1.id}"]`);
    const row2 = page.locator(`[data-menu-pane] [data-chat-session="${s2.id}"]`);
    await row1.waitFor({ timeout: 8000 });

    // a) 点第一个对话：顶部没有页签那一排（找不到外层 .dv-tab 可见元素），贴顶那一行只写当前对话标题
    await row1.click();
    await page.locator(`[data-chat-panel="${s1.id}"]`).waitFor({ timeout: 8000 });
    await settle();
    const tabCount1 = await countOuterTabs(page);
    const groups1 = await readOuterGroups(page);
    step(
      "顶部没有页签那一排且无溢出下拉",
      tabCount1.visibleTabs === 0 && tabCount1.overflows === 0,
      JSON.stringify(tabCount1),
    );
    step(
      "贴顶那一行只写当前对话标题且单栏不给叉",
      groups1.length === 1 && groups1[0].title === "对话甲" && !groups1[0].hasClose,
      JSON.stringify(groups1),
    );
    await shot("single");

    // b) 在第一个对话输入框里打草稿 → 侧栏点另一个对话：标题换了、没多出页签 → 点回第一个：草稿还在
    const draft = "草稿保留测试123";
    const textarea1 = page.locator(`[data-chat-panel="${s1.id}"] textarea`).first();
    await textarea1.fill(draft);
    await settle();

    await row2.click();
    await page.locator(`[data-chat-panel="${s2.id}"]`).waitFor({ timeout: 8000 });
    await settle();
    const tabCount2 = await countOuterTabs(page);
    const groups2 = await readOuterGroups(page);
    step(
      "侧栏点另一个对话：标题换了、没多出页签",
      tabCount2.visibleTabs === 0 && groups2.length === 1 && groups2[0].title === "对话乙",
      JSON.stringify({ tabCount2, groups2 }),
    );

    await row1.click();
    await page.locator(`[data-chat-panel="${s1.id}"]`).waitFor({ timeout: 8000 });
    await settle();
    const restoredDraft = await page.locator(`[data-chat-panel="${s1.id}"] textarea`).first().inputValue();
    const groupsBack = await readOuterGroups(page);
    step(
      "点回第一个对话：标题切回且输入框草稿仍在（缓存生效）",
      restoredDraft === draft && groupsBack.length === 1 && groupsBack[0].title === "对话甲",
      `draft="${restoredDraft}" title="${groupsBack[0]?.title}"`,
    );

    // c) 客户端档（?shell=desktop）用 CSSOM app-region + el.matches 核验拖动区
    if (size.shell === "desktop") {
      const coords = await page.evaluate(() => {
        const toggleBtn = document.querySelector("[data-topbar-buttons] button")?.getBoundingClientRect();
        const menuDrag = document.querySelector("[data-menu-drag]")?.getBoundingClientRect();
        const titleEl = document.querySelector("[data-group-title]")?.getBoundingClientRect();
        const voidEl = document
          .querySelector(".dv-groupview[data-top]:not([data-menu]) > .dv-tabs-and-actions-container > .dv-void-container")
          ?.getBoundingClientRect();
        return {
          topBlank:
            voidEl && voidEl.width > 40
              ? [Math.round(voidEl.left + voidEl.width / 2), Math.round(voidEl.top + voidEl.height / 2)]
              : null,
          menuBlank:
            menuDrag && toggleBtn
              ? [Math.round(Math.min(menuDrag.right - 12, toggleBtn.right + 24)), Math.round(menuDrag.top + menuDrag.height / 2)]
              : null,
          toggleBtn: toggleBtn ? [Math.round(toggleBtn.left + toggleBtn.width / 2), Math.round(toggleBtn.top + toggleBtn.height / 2)] : null,
          title: titleEl ? [Math.round(titleEl.left + titleEl.width / 2), Math.round(titleEl.top + titleEl.height / 2)] : null,
        };
      });
      const pts = Object.entries(coords)
        .filter(([, v]) => Boolean(v))
        .map(([k, [x, y]]) => [k, x, y]);
      const check = await evalAppRegionAtPoints(page, pts);
      const r = check.results;
      step(
        "客户端拖动区：贴顶空白与侧栏上方 44px 空白是 drag，按钮与标题是 no-drag",
        check.ruleCount > 0 &&
          r.topBlank?.region === "drag" &&
          r.topBlank?.cls.includes("dv-void-container") &&
          r.menuBlank?.region === "drag" &&
          r.menuBlank?.cls.includes("dm-menu-drag") &&
          r.toggleBtn?.region === "no-drag" &&
          r.title?.region === "no-drag",
        JSON.stringify(check),
      );
    }

    // d) 从侧栏拖第二个对话到版面右边缘：显示落点预览、多出一栏、两栏各写各的标题；点那一栏的叉回到一栏
    const dragRes = await dragSidebarItemToRightEdge(page, `chat:${s2.id}`);
    await settle();
    const groupsSplit = await readOuterGroups(page);
    step(
      "从侧栏拖到版面右边缘显示落点预览并分出第二栏",
      dragRes.ok &&
        dragRes.overlayVisible &&
        groupsSplit.length === 2 &&
        groupsSplit[0].title === "对话甲" &&
        groupsSplit[1].title === "对话乙" &&
        groupsSplit[0].hasClose &&
        groupsSplit[1].hasClose,
      JSON.stringify({ dragRes, groupsSplit }),
    );
    await shot("split");

    // 客户端档顺便核验分栏右端关闭按钮也是 no-drag
    if (size.shell === "desktop") {
      const closePt = await page.evaluate(() => {
        const closeBtn = document.querySelector(".dm-group-close")?.getBoundingClientRect();
        return closeBtn ? [["closeBtn", Math.round(closeBtn.left + closeBtn.width / 2), Math.round(closeBtn.top + closeBtn.height / 2)]] : [];
      });
      const closeCheck = await evalAppRegionAtPoints(page, closePt);
      step(
        "客户端分栏右端关闭按钮是 no-drag",
        closeCheck.results.closeBtn?.region === "no-drag",
        JSON.stringify(closeCheck.results),
      );
    }

    // 点右边那一栏的叉，回到一栏
    await page.locator(".dm-group-close").last().click();
    await settle();
    const groupsAfterClose = await readOuterGroups(page);
    step(
      "点分栏右端的叉回到一栏且单栏不再显示叉",
      groupsAfterClose.length === 1 && groupsAfterClose[0].title === "对话甲" && !groupsAfterClose[0].hasClose,
      JSON.stringify(groupsAfterClose),
    );

    // 侧栏对话右键菜单有「在右边分栏打开」和「重命名」，点分栏打开后再按 ⌘W 关掉当前栏
    await row2.click({ button: "right" });
    await page.locator('[data-session-menu-action="split-right"]').waitFor({ timeout: 3000 });
    const hasRename = (await page.locator('[data-session-menu-action="rename"]').count()) === 1;
    await page.locator('[data-session-menu-action="split-right"]').click();
    await settle();
    const groupsMenuSplit = await readOuterGroups(page);
    step(
      "侧栏对话右键菜单有「在右边分栏打开」与「重命名」并能分栏",
      hasRename && groupsMenuSplit.length === 2 && groupsMenuSplit[1].title === "对话乙",
      JSON.stringify({ hasRename, groupsMenuSplit }),
    );

    await page.keyboard.press("Meta+w");
    await settle();
    const groupsAfterCmdW = await readOuterGroups(page);
    step(
      "⌘W 在多栏时关掉当前这一栏，回到一栏并停在原对话",
      groupsAfterCmdW.length === 1 && groupsAfterCmdW[0].title === "对话甲" && !groupsAfterCmdW[0].hasClose,
      JSON.stringify(groupsAfterCmdW),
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
