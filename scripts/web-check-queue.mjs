/**
 * 排着的话（product.md 第 157 条：存在服务端、由服务端发）在几种情况下去哪了（假 agent，无头）：
 * 1. 这一轮出错收场：排着的不自动发出去（发了也只会一句句出错），服务端按住，界面把整队按原来的顺序拿回输入框；
 * 2. 输入框里正写着字时点旧消息的「放回输入框改」：接在后面，不盖掉正写的；
 * 3. 排了一句之后把页面关掉：这一轮跑完服务端照样发出去，回来看得到。
 */
export async function checkQueue({ chromium, startServer, size }) {
  // 先起浏览器再起服务：浏览器起不来（没装）就直接抛，不留下一个没人收的服务
  const browser = await chromium.launch({ headless: true });
  const server = startServer();
  const lines = [];
  let failed = 0;
  const step = (what, ok, actual) => {
    if (!ok) failed++;
    lines.push(`WEB ${size.name} [排队] ${what}=${ok ? "通过" : "没过"}${actual === undefined ? "" : `（${actual}）`}`);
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
    const url = await server.url;
    await page.goto(size.shell ? url.replace("/#", `/?shell=${size.shell}#`) : url);
    await page.locator("text=新对话").first().waitFor({ timeout: 8000 });
    await page.locator("text=新对话").first().click();
    const panel = page.locator("[data-chat-panel]").first();
    const input = panel.locator("textarea").first();
    await input.waitFor({ timeout: 8000 });
    const queue = panel.locator("[data-composer-queue]");
    const say = async (text) => {
      await input.fill(text);
      await input.press("Enter");
    };

    // ---- 1. 出错收场 ----
    // 「fail slow」跑一秒多才报错：趁它在跑排两句
    await say("fail slow");
    await page.waitForTimeout(300);
    await say("one");
    await say("two");
    const until = async (read, want) => {
      let got;
      for (let i = 0; i < 50; i++) {
        got = await read();
        if (got === want) break;
        await page.waitForTimeout(100);
      }
      return got;
    };
    const rows = async () => ((await queue.count()) ? (await queue.locator("button.truncate").allInnerTexts()).join("|") : "");
    const lined = await until(rows, "one|two");
    step("一轮在跑时两句排进了队里", lined === "one|two", lined);
    await panel.locator('[role="alert"]:not(.dv-live-region-assertive)').first().waitFor({ timeout: 8000 });
    const box = await until(() => input.inputValue(), "one\ntwo");
    step("这一轮出错了：队里不再排着", (await queue.count()) === 0);
    step("排着的按原来的顺序回到输入框", box === "one\ntwo", JSON.stringify(box));
    await page.waitForTimeout(600);
    const said = await panel.locator('[aria-label="放回输入框改一改"]').count();
    step("没有自己发出去（对话里只有主人最初那一句）", said === 1, `${said} 句`);
    const alerts = await panel.locator('[role="alert"]:not(.dv-live-region-assertive)').count();
    step("只出了一次错", alerts === 1, `${alerts} 条`);

    // ---- 2. 编辑不盖掉正写的 ----
    await panel.locator('[aria-label="放回输入框改一改"]').first().click();
    const merged = await input.inputValue();
    step("点旧消息的编辑：接在正写的后面，不盖掉", merged === "one\ntwo\nfail slow", JSON.stringify(merged));

    // ---- 3. 页面关着也照发 ----
    // 「busy 2」跑两秒正常收尾：排一句就把页面关掉，回来它已经发出去了
    await input.fill("");
    await say("busy 2");
    await page.waitForTimeout(300);
    await say("sent while away");
    const one = await until(rows, "sent while away");
    step("排进了队里", one === "sent while away", one);
    await page.goto("about:blank");
    await page.waitForTimeout(3200);
    await page.goto(size.shell ? url.replace("/#", `/?shell=${size.shell}#`) : url);
    const back = page.locator("[data-chat-panel]").first();
    await back.locator("textarea").first().waitFor({ timeout: 8000 });
    const sent = await until(async () => (await back.getByText("sent while away", { exact: true }).count()) > 0, true);
    step("页面关着的时候这一轮跑完，服务端把它发出去了", sent === true);
    const stale = await back.locator("textarea").first().inputValue();
    step("回来时没有躺在输入框里，也没还排着", stale === "" && (await back.locator("[data-composer-queue]").count()) === 0, JSON.stringify(stale));
    step("没有页面错误", errors.length === 0, errors.join(" | ") || undefined);
  } catch (err) {
    step("走完整套", false, String(err).slice(0, 300));
  } finally {
    await browser.close();
    server.stop();
  }
  return { lines, failed };
}
