/**
 * 灵动岛的无头自查（?view=island，和客户端里同一份页面；展开与否是页面自己听鼠标算的，见 use-island-hover.ts）：
 * 测试态带假的正在播放（DESKMATE_SEED=media）。收起 → 鼠标沿顶边扫到刘海 → 展开、两个默认组件有内容 →
 * 点暂停、正在播放真的停了 → 鼠标移走 → 收起。深浅两套各截一张展开的图。
 * 窗口的位置、穿透、形变舞台归主进程管，这里验不到（09-testing §8）。
 */
import path from "node:path";

export async function checkIsland({ chromium, startServer, out }) {
  const server = startServer({ DESKMATE_SEED: "media" });
  const browser = await chromium.launch({ headless: true });
  const lines = [];
  let failed = 0;
  const step = (what, ok, actual) => {
    if (!ok) failed++;
    lines.push(`WEB 灵动岛 ${what}=${ok ? "通过" : "没过"}${actual === undefined ? "" : `（${actual}）`}`);
  };
  try {
    const readyUrl = await server.url;
    const url = new URL(readyUrl);
    const token = new URLSearchParams(url.hash.slice(1)).get("token");
    /** 正在播放在不在放（回的形状里 playing 包在正在播放那一项里） */
    const playing = async () => {
      const res = await fetch(`${url.origin}/api/v1/media/getNowPlaying`, { headers: { authorization: `Bearer ${token}` } });
      return /"playing":(true|false)/.exec(JSON.stringify(await res.json()))?.[1];
    };
    for (const scheme of ["dark", "light"]) {
      const page = await browser.newPage({ viewport: { width: 900, height: 500 }, colorScheme: scheme, locale: "zh-CN" });
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));
      await page.goto(readyUrl.replace("/#", "/?view=island#"));
      await page.waitForTimeout(2000);
      const isOpen = () => page.evaluate(() => document.querySelector("[data-open]") !== null);
      await page.mouse.move(450, 450);
      await page.waitForTimeout(400);
      step(`${scheme} 鼠标不在岛上时收着`, !(await isOpen()));
      // 沿顶边扫过去，碰到刘海就该展开
      let at;
      for (let x = 10; x < 900 && at === undefined; x += 30) {
        await page.mouse.move(x, 12);
        await page.waitForTimeout(120);
        if (await isOpen()) at = x;
      }
      await page.waitForTimeout(500);
      const body = (await page.locator("body").innerText()).replace(/\s+/g, " ");
      step(`${scheme} 鼠标碰到刘海展开，正在播放和时钟有内容`, at !== undefined && /晴天/.test(body) && /\d{2}:\d{2}:\d{2}/.test(body), `x=${at} ${body.slice(0, 60)}`);
      await page.screenshot({ path: path.join(out, `island-${scheme}-open.png`) });
      if (scheme === "dark") {
        const before = await playing();
        await page.getByRole("button", { name: /暂停/ }).first().click();
        let after = before;
        for (let i = 0; i < 20 && after === before; i++) {
          await page.waitForTimeout(150);
          after = await playing();
        }
        step("岛上点暂停，正在播放停了", before === "true" && after === "false", `${before} → ${after}`);
      }
      await page.mouse.move(450, 480);
      await page.waitForTimeout(900);
      step(`${scheme} 鼠标离开后收起`, !(await isOpen()));
      step(`${scheme} 没有页面错误`, errors.length === 0, errors.slice(0, 2).join(" | "));
      await page.close();
    }
  } catch (e) {
    step("跑完", false, String(e).slice(0, 200));
  } finally {
    await browser.close();
    server.stop();
  }
  return { lines, failed };
}
