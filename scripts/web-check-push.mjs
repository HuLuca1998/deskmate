/**
 * 推送确认框与「Git 写」授权卡的无头自查（docs/adr-025-Git写操作第一批.md §3）：
 * 单独起一轮带 DESKMATE_SEED=push,grant 的无头服务，避免与常规工作台巡检互相遮挡。
 * 覆盖宽 / 中 / 手机 / 客户端四档：形态、分支流向、提交与文件计数、目录折叠、落后提示、
 * 强制推送下拉与第二步确认、Esc 取消后后端 listPushes 清空、Git 写授权卡及手机 ≥44×44 点击目标。
 */
import path from "node:path";

/** 从 READY 地址拆出 baseUrl 和 Bearer 令牌 */
function parseReadyUrl(rawUrl) {
  const u = new URL(rawUrl);
  const token = new URLSearchParams(u.hash.slice(1)).get("token") ?? "";
  return { baseUrl: `${u.protocol}//${u.host}`, token };
}

/** 调无头服务 GET /api/v1/workspace/listPushes，核对服务端真实队列（拆标准信封 { code: 0, data }） */
async function fetchPendingPushes(baseUrl, token) {
  const res = await fetch(`${baseUrl}/api/v1/workspace/listPushes`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`listPushes 失败: ${res.status}`);
  const body = await res.json();
  if (body?.code !== 0 || !Array.isArray(body.data)) {
    throw new Error(`listPushes 信封非法: ${JSON.stringify(body).slice(0, 120)}`);
  }
  return body.data;
}

/** 校验一组选择器的可见元素尺寸均不小于 44×44（手机触控目标） */
async function measureMinTouch(page, selectors) {
  return page.evaluate((sels) => {
    const els = sels.flatMap((s) => [...document.querySelectorAll(s)]);
    let minW = Number.POSITIVE_INFINITY;
    let minH = Number.POSITIVE_INFINITY;
    let count = 0;
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      count++;
      minW = Math.min(minW, r.width);
      minH = Math.min(minH, r.height);
    }
    return { count, minW: Math.round(minW), minH: Math.round(minH) };
  }, selectors);
}

export async function checkPushAndGrant({ chromium, startServer, size, out }) {
  const server = startServer({ DESKMATE_SEED: "push,grant" });
  const browser = await chromium.launch({ headless: true });
  const lines = [];
  let failed = 0;
  const step = (what, ok, actual) => {
    if (!ok) failed++;
    lines.push(
      `WEB ${size.name} [推送/授权] ${what}=${ok ? "通过" : "没过"}${actual === undefined ? "" : `（${actual}）`}`,
    );
  };
  const act = (loc) => (size.touch ? loc.tap() : loc.click());

  try {
    const context = await browser.newContext({
      viewport: { width: size.width, height: size.height },
      deviceScaleFactor: 2,
      isMobile: Boolean(size.touch),
      hasTouch: Boolean(size.touch),
      locale: "zh-CN",
      colorScheme: "dark",
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));
    const shot = (name) => page.screenshot({ path: path.join(out, `${size.id}-${name}.png`) });
    const settle = () => page.waitForTimeout(380);

    const readyUrl = await server.url;
    const { baseUrl, token } = parseReadyUrl(readyUrl);
    await page.goto(size.shell ? readyUrl.replace("/#", `/?shell=${size.shell}#`) : readyUrl);

    // 1. 推送确认框出现
    const pushDialog = page.locator("[data-workspace-push-dialog]");
    await pushDialog.waitFor({ timeout: 8000 });
    await settle();
    const dialogBox = await pushDialog.boundingBox();
    const inViewport =
      Boolean(dialogBox) &&
      dialogBox.x >= -1 &&
      dialogBox.y >= -1 &&
      dialogBox.x + dialogBox.width <= size.width + 2 &&
      dialogBox.y + dialogBox.height <= size.height + 2;
    step(
      "推送确认框出现且在视口内",
      inViewport,
      dialogBox ? `${Math.round(dialogBox.width)}×${Math.round(dialogBox.height)}` : "无",
    );

    if (size.touch) {
      const fullScreen =
        Boolean(dialogBox) &&
        dialogBox.width >= size.width - 2 &&
        dialogBox.height >= size.height - 2;
      step(
        "手机档推送框整屏显示",
        fullScreen,
        dialogBox ? `${Math.round(dialogBox.width)}×${Math.round(dialogBox.height)}` : "无",
      );
      const touch = await measureMinTouch(page, [
        "[data-push-close]",
        "[data-push-tab]",
        "[data-push-cancel]",
        "[data-push-submit]",
        "[data-push-more-trigger]",
      ]);
      step(
        "手机档推送框点击目标 >= 44×44",
        touch.count >= 5 && touch.minW >= 44 && touch.minH >= 44,
        `${touch.count} 个，最小 ${touch.minW}×${touch.minH}`,
      );
    }

    // 2. 分支流向行
    const localBranch = (await page.locator("[data-push-local-branch]").innerText()).trim();
    const remoteTarget = (await page.locator("[data-push-remote-target]").innerText()).trim();
    step(
      "头上分支流向正确",
      localBranch === "feat/session-views" && remoteTarget === "origin : feat/session-views",
      `${localBranch} → ${remoteTarget}`,
    );

    // 3. 落后提示在且禁用普通推送
    const behindText = (await page.locator("[data-push-behind-notice]").innerText()).trim();
    const pushDisabled = await page.locator("[data-push-submit]").isDisabled();
    step(
      "落后远端提示在且普通推送禁用",
      behindText.includes("3") && pushDisabled,
      `disabled=${pushDisabled}`,
    );

    // 4. 提交数和文件数
    const commitRows = await page.locator("[data-push-commit]").count();
    if (size.touch) {
      const tabCommitsText = await page.locator('[data-push-tab="commits"]').innerText();
      const tabFilesText = await page.locator('[data-push-tab="files"]').innerText();
      step(
        "提交数和文件数正确",
        commitRows === 22 && tabCommitsText.includes("22") && tabFilesText.includes("46"),
        `提交行=${commitRows}，页签=${tabCommitsText}/${tabFilesText}`,
      );
      await shot("push-dark");
      await page.emulateMedia({ colorScheme: "light" });
      await settle();
      await shot("push-light");
      await page.emulateMedia({ colorScheme: "dark" });
      await settle();
      // 切到文件页签检查目录树与 44×44 目录按钮
      await act(page.locator('[data-push-tab="files"]'));
      await settle();
      await shot("push-files-dark");
      const treeTouch = await measureMinTouch(page, [
        "[data-push-expand-all]",
        "[data-push-collapse-all]",
        "[data-push-tree-dir]",
      ]);
      step(
        "手机档文件树操作目标 >= 44×44",
        treeTouch.count >= 3 && treeTouch.minW >= 44 && treeTouch.minH >= 44,
        `${treeTouch.count} 个，最小 ${treeTouch.minW}×${treeTouch.minH}`,
      );
    } else {
      const commitCountAttr = await page.locator("[data-push-commit-count]").getAttribute("data-push-commit-count");
      const fileCountAttr = await page.locator("[data-push-file-count]").getAttribute("data-push-file-count");
      step(
        "提交数和文件数正确",
        commitRows === 22 && commitCountAttr === "22" && fileCountAttr === "46",
        `提交=${commitCountAttr}(行 ${commitRows})，文件=${fileCountAttr}`,
      );
      await shot("push-dark");
      await page.emulateMedia({ colorScheme: "light" });
      await settle();
      await shot("push-light");
      await page.emulateMedia({ colorScheme: "dark" });
      await settle();
    }

    // 5. 目录能折叠 & 折叠全部 / 展开全部
    const filesBefore = await page.locator("[data-push-tree-file]").count();
    const firstDir = page.locator("[data-push-tree-dir]").first();
    await act(firstDir);
    await settle();
    const expandedAfter = await firstDir.getAttribute("data-expanded");
    const filesAfterOne = await page.locator("[data-push-tree-file]").count();
    await act(page.locator("[data-push-collapse-all]"));
    await settle();
    const filesAfterAll = await page.locator("[data-push-tree-file]").count();
    await act(page.locator("[data-push-expand-all]"));
    await settle();
    const filesRestored = await page.locator("[data-push-tree-file]").count();
    step(
      "目录能折叠与展开全部",
      filesBefore > 0 &&
        expandedAfter === "false" &&
        filesAfterOne < filesBefore &&
        filesAfterAll === 0 &&
        filesRestored === filesBefore,
      `${filesBefore} → 折单目录 ${filesAfterOne} → 全折 ${filesAfterAll} → 全展 ${filesRestored}`,
    );

    // 6. 强制推送在下拉里且有第二步确认
    await act(page.locator("[data-push-more-trigger]"));
    await settle();
    const forceOption = page.locator("[data-push-force-option]");
    const hasForceOption = (await forceOption.count()) === 1 && (await forceOption.innerText()).includes("强制推送");
    await act(forceOption);
    await settle();
    const forceConfirm = page.locator("[data-push-force-confirm]");
    const forceConfirmText = (await forceConfirm.count()) === 1 ? await forceConfirm.innerText() : "";
    const hasStep2 =
      hasForceOption &&
      forceConfirmText.includes("3") &&
      (await page.locator("[data-push-force-submit]").count()) === 1 &&
      (await page.locator("[data-push-force-back]").count()) === 1;
    step("强制推送在下拉里且有第二步确认", hasStep2, hasStep2 ? "下拉含强制推送且展示覆盖后果" : forceConfirmText);
    await shot("push-force");

    // 退回第一步再按 Esc 取消整个推送框
    await act(page.locator("[data-push-force-back]"));
    await settle();
    await page.keyboard.press("Escape");
    await settle();
    const pushClosed = (await pushDialog.count()) === 0;
    const serverPushes = await fetchPendingPushes(baseUrl, token);
    step(
      "Esc 取消后框消失且 listPushes 变空",
      pushClosed && Array.isArray(serverPushes) && serverPushes.length === 0,
      `dialog=${await pushDialog.count()}，listPushes=${Array.isArray(serverPushes) ? serverPushes.length : "非法"}`,
    );

    // 7. 授权卡出现且有「Git 写」行与后果说明
    const grantDialog = page.locator("[data-workspace-grant-dialog]");
    await grantDialog.waitFor({ timeout: 8000 });
    await settle();
    const gitWriteCap = page.locator('[data-workspace-cap="gitWrite"]');
    const gitWriteCapText = (await gitWriteCap.count()) === 1 ? (await gitWriteCap.innerText()).trim() : "";
    const gitWriteNoteText =
      (await page.locator("[data-workspace-git-write-note]").count()) === 1
        ? (await page.locator("[data-workspace-git-write-note]").innerText()).trim()
        : "";
    const grantTitleText = (await grantDialog.locator('[data-slot="dialog-title"]').innerText()).trim();
    step(
      "授权卡含 Git 写能力行与后果说明",
      gitWriteCapText.includes("Git 写") &&
        gitWriteCapText.includes("推送") &&
        gitWriteNoteText.includes("再问你一次") &&
        grantTitleText.includes("Git 写"),
      `${grantTitleText} | ${gitWriteCapText}`,
    );

    const grantBtns = await page.evaluate(() => {
      const deny = document.querySelector("[data-workspace-grant-deny]");
      const allow = document.querySelector("[data-workspace-grant-allow]");
      return {
        denyText: deny?.textContent?.trim() ?? null,
        denyAria: deny?.getAttribute("aria-label") ?? "",
        allowText: allow?.textContent?.trim() ?? null,
        allowAria: allow?.getAttribute("aria-label") ?? "",
      };
    });
    step(
      "授权卡同意/拒绝为纯图标按钮且具无障碍名",
      grantBtns.denyText === "" && grantBtns.allowText === "" && grantBtns.denyAria.length > 0 && grantBtns.allowAria.length > 0,
      JSON.stringify(grantBtns),
    );

    if (size.touch) {
      const grantTouch = await measureMinTouch(page, [
        "[data-workspace-grant-deny]",
        "[data-workspace-grant-allow]",
      ]);
      step(
        "手机档授权卡按钮 >= 44×44",
        grantTouch.count === 2 && grantTouch.minW >= 44 && grantTouch.minH >= 44,
        `${grantTouch.count} 个，最小 ${grantTouch.minW}×${grantTouch.minH}`,
      );
    }

    await shot("grant-dark");
    await page.emulateMedia({ colorScheme: "light" });
    await settle();
    await shot("grant-light");
    await page.emulateMedia({ colorScheme: "dark" });

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    step("推送与授权场景不出横向滚动", overflow <= 0, `多出 ${overflow}px`);
    step("推送与授权场景页面无报错", errors.length === 0, errors.join(" | "));
  } catch (err) {
    step("推送与授权自查走完全程", false, String(err?.message ?? err).split("\n")[0].slice(0, 200));
  } finally {
    await browser.close();
    server.stop();
  }
  return { lines, failed };
}
