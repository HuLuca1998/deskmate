/**
 * 「引导」的无头自查（product.md 第 156 条，假 agent）：
 * 1. 一轮在跑时发的话排进队里，那一行有「引导」「拿回去改」「不发」三个按钮（深浅截图）；
 * 2. 点「引导」：这句离队、当场进这一轮，对话里多一句带「引导」标记的话，agent 接着说，这一轮没断；
 * 3. 这一轮收不了的（假 agent 认「nosteer」）：留在队里原来的位置，给一句提示；
 * 4. 没有一轮在跑时不排队，自然也没有「引导」。
 */
import path from "node:path";

export async function checkSteer({ chromium, startServer, size, out }) {
  // 先起浏览器再起服务：浏览器起不来（没装）就直接抛，不留下一个没人收的服务
  const browser = await chromium.launch({ headless: true });
  const server = startServer();
  const lines = [];
  let failed = 0;
  const step = (what, ok, actual) => {
    if (!ok) failed++;
    lines.push(`WEB ${size.name} [引导] ${what}=${ok ? "通过" : "没过"}${actual === undefined ? "" : `（${actual}）`}`);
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
    const settle = () => page.waitForTimeout(350);
    const both = async (name) => {
      for (const scheme of ["light", "dark"]) {
        await page.emulateMedia({ colorScheme: scheme });
        await settle();
        await page.screenshot({ path: path.join(out, `${size.id}-${name}-${scheme}.png`) });
      }
    };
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
    // 队列存在服务端，增删要等推送回来：等到是这几句为止（到点没等到就回当时的样子）
    const rowsAre = async (want) => {
      let got = [];
      for (let i = 0; i < 40; i++) {
        got = (await queue.count()) ? await queue.locator("button.truncate").allInnerTexts() : [];
        if (got.join("|") === want) break;
        await page.waitForTimeout(100);
      }
      return got.join("|");
    };

    // ---- 4（先看）：没有一轮在跑，发出去就是一轮，不排队 ----
    // 「perm」那场戏停在一张权限卡上：这一轮一直在跑
    await say("perm");
    await panel.locator("[data-ask-pending]").first().waitFor({ timeout: 8000 });
    step("没有一轮在跑时直接发出，不排队", (await queue.count()) === 0);

    // ---- 1. 排队的那一行 ----
    await say("nosteer first");
    await say("also this");
    await queue.waitFor({ timeout: 3000 });
    await rowsAre("nosteer first|also this");
    const rows = queue.locator("[data-queue-steer]");
    step("排着两句，每句都有「引导」", (await rows.count()) === 2, `${await rows.count()} 个`);
    const tip = await rows.first().getAttribute("aria-label");
    step("「引导」是图标按钮，用途写在标签里", (tip ?? "").startsWith("引导"), tip ?? "");
    const box = await rows.first().boundingBox();
    step("按钮在窗口里", !!box && box.x >= 0 && box.x + box.width <= size.width, JSON.stringify(box));
    await rows.first().hover();
    await both("steer-queue");

    // ---- 3. 收不了的留在队里 ----
    await rows.first().click();
    await page.getByText("这一轮现在插不进话").first().waitFor({ timeout: 5000 });
    const kept = await rowsAre("nosteer first|also this");
    step("收不了的回到队里原来的位置", kept === "nosteer first|also this", kept);
    step("对话里没多记一句", (await panel.locator("[data-steered]").count()) === 0);

    // ---- 2. 引导进这一轮 ----
    await rows.nth(1).click();
    await panel.locator("[data-steered]").first().waitFor({ timeout: 5000 });
    await panel.getByText("Steered — now also: also this").first().waitFor({ timeout: 5000 });
    const left = await rowsAre("nosteer first");
    step("引导的那句离队，别的还排着", left === "nosteer first", left);
    step("对话里那句带着「引导」标记", (await panel.locator("[data-steered]").innerText()).includes("引导"));
    step("这一轮没断：权限卡还在等", (await panel.locator("[data-ask-pending]").count()) === 1);
    const inOrder = await panel.evaluate((el) => {
      const mark = el.querySelector("[data-steered]");
      const reply = [...el.querySelectorAll("p, div")].find((n) => n.textContent?.startsWith("Steered — now also"));
      return Boolean(mark && reply && mark.compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    step("那句话排在 agent 对它的回应前面", inOrder);
    await page.mouse.move(5, 5);
    await both("steer-done");
    step("没有页面错误", errors.length === 0, errors.join(" | ") || undefined);
  } catch (err) {
    step("走完整套", false, String(err).slice(0, 300));
  } finally {
    await browser.close();
    server.stop();
  }
  return { lines, failed };
}
