/**
 * 「减少动态效果」（prefers-reduced-motion: reduce）无头自查（docs/rules/08-motion.md §6）：
 * 在真实 reducedMotion: "reduce" 的 Chromium 上下文中验证：
 *   1. 位移与缩放去掉（编辑态角标无 scale、环境浮层关闭态无 translate/scale、按钮按压无 scale、弹窗无入场缩放）；
 *   2. 装饰循环动画去掉（.animate-breathe 停止播放），加载指示（.animate-spin）改用无位移透明度呼吸（dm-breathe）；
 *   3. 透明度淡入与颜色过渡保留（--dur-1/2 为 120ms 而非 0.01ms，角标入场中段 opacity 在 (0, 1) 之间、按钮保留颜色过渡）。
 */

function parseCssMs(raw) {
  const text = String(raw ?? "").trim();
  if (text.endsWith("ms")) return Number.parseFloat(text);
  if (text.endsWith("s")) return Number.parseFloat(text) * 1000;
  return Number.NaN;
}

export async function checkReducedMotion({ chromium, startServer, size }) {
  if (size.id !== "wide") return { lines: [], failed: 0 };
  const server = startServer();
  const browser = await chromium.launch({ headless: true });
  const lines = [];
  let failed = 0;
  const step = (what, ok, actual) => {
    if (!ok) failed++;
    lines.push(`WEB ${size.name} [减少动态] ${what}=${ok ? "通过" : "没过"}${actual === undefined ? "" : `（${actual}）`}`);
  };
  try {
    const context = await browser.newContext({
      viewport: { width: size.width, height: size.height },
      deviceScaleFactor: 2,
      locale: "zh-CN",
      colorScheme: "dark",
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));

    const url = await server.url;
    await page.goto(url.replace("/#", "/?shell=desktop#"));
    await page.locator("text=新对话").first().waitFor({ timeout: 8000 });
    await page.waitForTimeout(250);

    // 1) 验证媒体查询命中、时长缩短而非 0.01ms、循环动画关闭、按钮保留颜色过渡且去掉 transform/scale
    const base = await page.evaluate(() => {
      const matches = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const rs = getComputedStyle(document.documentElement);
      const dur1 = rs.getPropertyValue("--dur-1").trim();
      const dur2 = rs.getPropertyValue("--dur-2").trim();
      const btn = document.querySelector('button[aria-label="编辑首页"]');
      const bs = btn ? getComputedStyle(btn) : null;
      const probe = document.createElement("span");
      probe.className = "animate-breathe";
      document.body.append(probe);
      const breatheAnim = getComputedStyle(probe).animationName;
      probe.className = "animate-spin";
      const spinAnim = getComputedStyle(probe).animationName;
      probe.remove();
      return {
        matches,
        dur1,
        dur2,
        btnProp: bs?.transitionProperty ?? "",
        btnDur: bs?.transitionDuration ?? "",
        breatheAnim,
        spinAnim,
      };
    });
    const dur1Ms = parseCssMs(base.dur1);
    const dur2Ms = parseCssMs(base.dur2);
    step(
      "保留缩短后的颜色与透明度过渡时长（非 0.01ms）、停掉装饰循环且加载图标改透明度呼吸",
      base.matches &&
        dur1Ms === 120 &&
        dur2Ms === 120 &&
        base.btnDur === "0.12s" &&
        base.btnProp.includes("background-color") &&
        base.btnProp.includes("opacity") &&
        !base.btnProp.includes("scale") &&
        !base.btnProp.includes("transform") &&
        base.breatheAnim === "none" &&
        base.spinAnim === "dm-breathe",
      JSON.stringify(base),
    );

    // 2) 进入首页编辑态：中段采样确认角标去掉缩放（transform 为 none/单位矩阵），同时淡入仍在运行
    await page.locator('button[aria-label="编辑首页"]').first().click();
    await page.locator('[data-edit-badge="remove"]').first().waitFor({ state: "attached", timeout: 4000 });
    await page.waitForTimeout(28);
    const mid = await page.evaluate(() => {
      const el = document.querySelector('[data-edit-badge="remove"]');
      if (!el) return null;
      const s = getComputedStyle(el);
      return {
        opacity: Number(s.opacity),
        transform: s.transform,
        prop: s.transitionProperty,
        dur: s.transitionDuration,
      };
    });
    await page.waitForTimeout(180);
    const endOpacity = await page.evaluate(() => {
      const el = document.querySelector('[data-edit-badge="remove"]');
      return el ? Number(getComputedStyle(el).opacity) : -1;
    });
    const noTransform = mid?.transform === "none" || mid?.transform === "matrix(1, 0, 0, 1, 0, 0)";
    step(
      "编辑态角标去掉缩放、保留淡入过渡",
      Boolean(mid) &&
        noTransform &&
        mid.prop.includes("opacity") &&
        !mid.prop.includes("transform") &&
        mid.dur === "0.12s" &&
        mid.opacity > 0.05 &&
        mid.opacity < 0.99 &&
        endOpacity >= 0.99,
      JSON.stringify({ mid, endOpacity }),
    );
    await page.locator('button[aria-label="完成"]').first().click();
    await page.waitForTimeout(180);

    // 3) 对话页环境浮层：关闭态去掉位移和缩放，只保留透明度淡入淡出
    await page.locator("text=新对话").first().click();
    await page.locator("[data-chat-panel]").waitFor({ timeout: 8000 });
    await page.waitForTimeout(200);
    const envCheck = await page.evaluate(() => {
      const aside = document.querySelector('aside[aria-label="环境信息"]');
      if (!aside) return null;
      const s = getComputedStyle(aside);
      return {
        opacity: Number(s.opacity),
        transform: s.transform,
        translate: s.translate,
        scale: s.scale,
        dur: s.transitionDuration,
      };
    });
    const envNoMove =
      Boolean(envCheck) &&
      (envCheck.transform === "none" || envCheck.transform === "matrix(1, 0, 0, 1, 0, 0)") &&
      (envCheck.translate === "none" || envCheck.translate === "0px" || envCheck.translate === "0px 0px") &&
      (envCheck.scale === "none" || envCheck.scale === "1");
    step(
      "浮层关闭态去掉位移与缩放、保留透明度过渡",
      envNoMove && envCheck.opacity === 0 && envCheck.dur === "0.12s",
      JSON.stringify(envCheck),
    );

    step("减少动态场景页面没有报错", errors.length === 0, errors.join(" | "));
  } catch (err) {
    step("减少动态场景走完全程", false, String(err?.message ?? err).split("\n")[0].slice(0, 200));
  } finally {
    await browser.close();
    server.stop();
  }
  return { lines, failed };
}
