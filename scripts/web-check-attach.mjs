/**
 * 对话附件与 @ 引用的无头自查（docs/adr-031）：新开一个对话，
 * 粘贴一张大图、粘贴一大段文字、用「+」选一个文件、拖一个文件进来、打 @ 选项目里的文件，
 * 看附件条、@ 弹窗、拖放遮罩；发出去后看气泡上方的附件、点开大图和文字，假 agent 回它收到的内容块。
 * 深浅各截一张，量没有横向滚动、页面没报错。
 */
import path from "node:path";
import { toggleView } from "./web-check-views.mjs";

export async function checkAttachments({ chromium, startServer, size, out }) {
	const server = startServer();
	const browser = await chromium.launch({ headless: true });
	const lines = [];
	let failed = 0;
	const step = (what, ok, actual) => {
		if (!ok) failed++;
		lines.push(
			`WEB ${size.name} [附件] ${what}=${ok ? "通过" : "没过"}${actual === undefined ? "" : `（${actual}）`}`,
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
		const shot = (name) =>
			page.screenshot({ path: path.join(out, `${size.id}-${name}.png`) });
		const settle = () => page.waitForTimeout(380);
		const both = async (name) => {
			await shot(`${name}-dark`);
			await page.emulateMedia({ colorScheme: "light" });
			await settle();
			await shot(`${name}-light`);
			await page.emulateMedia({ colorScheme: "dark" });
			await settle();
		};

		const readyUrl = await server.url;
		await page.goto(
			size.shell ? readyUrl.replace("/#", `/?shell=${size.shell}#`) : readyUrl,
		);
		await page.locator("text=新对话").first().waitFor({ timeout: 8000 });
		await page.locator("text=新对话").first().click();
		await page.locator("[data-chat-panel]").waitFor({ timeout: 8000 });
		await settle();
		const input = page.locator("[data-chat-panel] textarea").first();
		await input.waitFor({ timeout: 8000 });

		// 1. 粘贴一张 2400×1500 的截图：先缩小再传，传完是一张缩略图
		await input.evaluate(async (el) => {
			const c = document.createElement("canvas");
			c.width = 2400;
			c.height = 1500;
			const g = c.getContext("2d");
			const grad = g.createLinearGradient(0, 0, 2400, 1500);
			grad.addColorStop(0, "#4f46e5");
			grad.addColorStop(1, "#06b6d4");
			g.fillStyle = grad;
			g.fillRect(0, 0, 2400, 1500);
			const blob = await new Promise((r) => c.toBlob(r, "image/png"));
			const dt = new DataTransfer();
			dt.items.add(new File([blob], "image.png", { type: "image/png" }));
			el.dispatchEvent(
				new ClipboardEvent("paste", {
					clipboardData: dt,
					bubbles: true,
					cancelable: true,
				}),
			);
		});
		const img = page.locator(
			'[data-composer] [data-attachment="image"][data-state="ready"]',
		);
		await img.first().waitFor({ timeout: 10_000 });
		step("粘贴图片出缩略图并传好", (await img.count()) === 1);

		// 2. 粘贴 30 行文字：折成一张文字卡，不进输入框
		await input.evaluate((el) => {
			const dt = new DataTransfer();
			dt.setData(
				"text/plain",
				Array.from({ length: 30 }, (_, i) => `log line ${i + 1}`).join("\n"),
			);
			el.dispatchEvent(
				new ClipboardEvent("paste", {
					clipboardData: dt,
					bubbles: true,
					cancelable: true,
				}),
			);
		});
		const textCard = page.locator(
			'[data-composer] [data-attachment="text"][data-state="ready"]',
		);
		await textCard.first().waitFor({ timeout: 8000 });
		step(
			"长文字折成卡、输入框里没有",
			(await input.inputValue()) === "",
			await textCard.first().innerText(),
		);

		// 3. 「+」→ 添加文件或照片
		await page.locator("[data-composer-plus]").click();
		await settle();
		await shot("attach-plus-menu-dark");
		await page.keyboard.press("Escape");
		await page.locator("[data-composer-file-input]").setInputFiles({
			name: "notes.md",
			mimeType: "text/markdown",
			buffer: Buffer.from("# Notes\n\n- one\n- two\n"),
		});
		const fileCard = page.locator(
			'[data-composer] [data-attachment="file"][data-state="ready"]',
		);
		await fileCard.first().waitFor({ timeout: 8000 });
		step(
			"「+」选的文件出文件卡",
			(await fileCard.first().innerText()).includes("notes.md"),
		);

		// 4. 拖一个文件进对话：盖一层遮罩，松手收下
		const dt = await page.evaluateHandle(() => {
			const d = new DataTransfer();
			d.items.add(new File(["a,b\n1,2\n"], "data.csv", { type: "text/csv" }));
			return d;
		});
		const panel = page.locator("[data-chat-panel]").first();
		await panel.dispatchEvent("dragenter", { dataTransfer: dt });
		await panel.dispatchEvent("dragover", { dataTransfer: dt });
		await page.locator("[data-drop-overlay]").waitFor({ timeout: 3000 });
		await settle();
		await shot("attach-drop-dark");
		await panel.dispatchEvent("drop", { dataTransfer: dt });
		await page
			.locator("[data-drop-overlay]")
			.waitFor({ state: "detached", timeout: 3000 });
		await page
			.locator('[data-composer] [data-attachment="file"][data-state="ready"]')
			.nth(1)
			.waitFor({ timeout: 8000 });
		step(
			"拖进来的文件收下、遮罩收起",
			(await page.locator("[data-composer] [data-attachment]").count()) === 4,
		);

		// 5. 打 @ 弹出项目文件，选 hello.ts
		await input.click();
		await input.pressSequentially("看看 @hel");
		const pop = page.locator("[data-mention-popup]");
		await pop.waitFor({ timeout: 5000 });
		await page
			.locator('[data-mention-popup] [role="option"]')
			.first()
			.waitFor({ timeout: 5000 });
		const options = await page
			.locator('[data-mention-popup] [role="option"]')
			.allInnerTexts();
		step(
			"@ 弹出项目里对得上的文件",
			options.some((o) => o.includes("hello.ts")),
			options.join(" | "),
		);
		const onTop = await pop.evaluate((el) => {
			const r = el.getBoundingClientRect();
			const hit = document.elementFromPoint(r.left + r.width / 2, r.top + 12);
			return el.contains(hit);
		});
		step("@ 弹窗盖在对话区上面", onTop);
		await settle();
		await shot("attach-mention-dark");
		await input.press("Enter");
		const value = await input.inputValue();
		step(
			"回车把 @路径 插进输入框、不发送",
			value === "看看 @src/hello.ts ",
			JSON.stringify(value),
		);
		await input.pressSequentially("里面写了什么，再看附件");
		const marked = await page.locator("[data-mention-mirror] mark").count();
		step("插进去的 @路径 垫了底色", marked === 1);
		await both("attach-composer");

		// 6. 发出去：气泡上方摆附件，正文里的 @ 是能点的文件，假 agent 回收到的内容块
		await input.press("Enter");
		const sent = page.locator("[data-chat-feed] [data-attachments]").first();
		await sent.waitFor({ timeout: 8000 });
		const reply = page.locator("text=/BLOCKS /").first();
		await reply.waitFor({ timeout: 10_000 }).catch(() => {});
		const said = (await reply.count()) ? await reply.innerText() : "";
		step(
			"agent 收到图片、内嵌文字和 @ 引用",
			said.includes("image") &&
				said.includes("resource") &&
				said.includes("link:src/hello.ts"),
			said.slice(0, 160),
		);
		step(
			"气泡上方 4 个附件、正文里 @ 变成文件",
			(await sent.locator("[data-attachment]").count()) === 4 &&
				(await page
					.locator('[data-chat-feed] [data-file-ref="src/hello.ts"]')
					.count()) === 1,
		);
		step(
			"发完输入框和附件条清空",
			(await input.inputValue()) === "" &&
				(await page.locator("[data-composer] [data-attachment]").count()) === 0,
		);
		await settle();
		await both("attach-sent");

		// 7. 点图片看大图、点文字卡看全文
		await sent.locator('[data-attachment="image"] button').first().click();
		const box = page.locator("[data-lightbox] img");
		await box.waitFor({ timeout: 5000 });
		await page
			.waitForFunction(
				() => document.querySelector("[data-lightbox] img")?.naturalWidth > 0,
				null,
				{ timeout: 5000 },
			)
			.catch(() => {});
		const shown = await box.evaluate((el) => ({
			w: el.naturalWidth,
			h: el.naturalHeight,
		}));
		step(
			"点图看大图（传上去前缩到长边 2000）",
			shown.w === 2000 && shown.h === 1250,
			`${shown.w}×${shown.h}`,
		);
		await settle();
		await both("attach-lightbox");
		await page.keyboard.press("Escape");
		await settle();
		await sent.locator('[data-attachment="text"] button').first().click();
		const textDialog = page.locator("[data-text-dialog] pre");
		await textDialog.waitFor({ timeout: 5000 });
		await page
			.waitForFunction(
				() =>
					document
						.querySelector("[data-text-dialog] pre")
						?.textContent?.includes("log line 30"),
				null,
				{ timeout: 5000 },
			)
			.catch(() => {});
		step(
			"点文字卡看全文",
			(await textDialog.innerText()).includes("log line 30"),
		);
		await settle();
		await shot("attach-text-dark");
		await page.keyboard.press("Escape");
		await settle();

		const overflow = await page.evaluate(() => {
			const feed = document.querySelector("[data-chat-feed]");
			return feed ? feed.scrollWidth - feed.clientWidth : 0;
		});
		// 8. 插件页面往对话里加引用（插件接口 2.3，adr-031 §8）：自查插件的视图里点一下，@src/ 进输入框、垫底色
		const opened = await toggleView(page, { key: "bench/tree" }, { settle });
		const frame = page
			.frameLocator('[data-workbench-view="bench/tree"] iframe')
			.first();
		const addBtn = frame.locator("[data-add-ref]");
		const addShown = await addBtn
			.waitFor({ state: "visible", timeout: 8000 })
			.then(
				() => true,
				() => false,
			);
		if (addShown) await addBtn.click();
		await frame
			.locator("[data-add-ref][data-result]")
			.waitFor({ timeout: 5000 })
			.catch(() => {});
		const result = addShown
			? await addBtn.getAttribute("data-result")
			: "没开出视图";
		await settle();
		const afterAdd = await input.inputValue();
		step(
			"插件视图把 @src/ 放进输入框、垫了底色",
			opened &&
				result === "src/" &&
				afterAdd === "@src/ " &&
				(await page.locator("[data-mention-mirror] mark").count()) === 1,
			`${result} ${JSON.stringify(afterAdd)}`,
		);
		step(
			"加完焦点回到输入框",
			await input.evaluate((el) => document.activeElement === el),
		);
		await shot("attach-addref-dark");

		step("对话区没有横向滚动", overflow <= 1, `${overflow}px`);
		step("页面没报错", errors.length === 0, errors.join(" / "));
		await context.close();
	} catch (e) {
		step("走完一遍", false, String(e).slice(0, 300));
	} finally {
		await browser.close();
		server.stop();
	}
	return { lines, failed };
}
