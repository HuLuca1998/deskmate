/**
 * 网页里添加项目时选文件夹对话框的无头自查（product.md 第 117 条）：
 * 在所有尺寸（wide / mid / phone / client）里点「添加项目」→ 弹自绘选文件夹框 → 跳转到受控临时目录
 * （不在真实个人目录里乱点）→ 存深浅双主题截图 → 进子目录、空目录、回上一层、错误路径态 →
 * 选定一个文件夹确认添加 → 验证项目清单多出该项目；宽档额外验证 >1000 子目录的未列全提示与虚拟滚动节点数。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export async function checkFolderPicker({ page, size, step, shot, settle }) {
  const act = (loc) => (size.touch ? loc.tap() : loc.click());
  const tmpRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "deskmate-picker-check-")));
  const alphaDir = path.join(tmpRoot, "alpha-project");
  const betaDir = path.join(tmpRoot, "beta-workspace");
  const subDir = path.join(alphaDir, "sub-inside");
  const emptyDir = path.join(alphaDir, "empty-leaf");
  const longDir = path.join(
    tmpRoot,
    "very-long-folder-name-for-mobile-truncation-check-2026-12-11-abcdefghijklmnopqrstuvwxyz",
  );
  const manyDir = size.id === "wide" ? path.join(tmpRoot, "many-folders") : null;

  try {
    fs.mkdirSync(subDir, { recursive: true });
    fs.mkdirSync(emptyDir, { recursive: true });
    fs.mkdirSync(betaDir, { recursive: true });
    fs.mkdirSync(longDir, { recursive: true });
    if (manyDir) {
      fs.mkdirSync(manyDir, { recursive: true });
      for (let i = 0; i < 1005; i++) {
        fs.mkdirSync(path.join(manyDir, `dir-${String(i).padStart(4, "0")}`));
      }
    }

    // 手机档先确保侧栏抽屉是开着的
    if (size.touch) {
      const drawerVisible = (await page.locator('[data-compact-drawer][data-open="true"]').count()) === 1;
      if (!drawerVisible) {
        await act(page.locator("[data-compact-menu-trigger]"));
        await settle();
      }
    }

    const addBtn = size.touch
      ? page.locator("[data-compact-drawer] [data-project-add]").first()
      : page.locator("[data-menu-pane] [data-project-add]").first();
    await addBtn.waitFor({ state: "visible", timeout: 8000 });
    await act(addBtn);

    const dialog = page.locator("[data-folder-picker]");
    await dialog.waitFor({ state: "visible", timeout: 8000 });
    await settle();

    const input = page.locator("[data-folder-picker-input]");
    const initialPath = await input.inputValue();
    step("点添加项目打开选文件夹框并默认定位个人目录", initialPath.length > 0, initialPath);

    // 立刻跳到受控临时目录，不在个人目录里操作
    await input.fill(tmpRoot);
    await act(page.locator("[data-folder-picker-go]"));
    await page.locator(`[data-folder-picker-row="${alphaDir}"]`).waitFor({ state: "visible", timeout: 8000 });
    await settle();

    const layoutCheck = await page.evaluate(() => {
      const dlg = document.querySelector("[data-folder-picker]");
      const dr = dlg ? dlg.getBoundingClientRect() : null;
      const docOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      const dlgOverflow = dlg ? dlg.scrollWidth - dlg.clientWidth : 0;
      const touchEls = [
        ...document.querySelectorAll(
          "[data-folder-picker-up], [data-folder-picker-home], [data-folder-picker-go], [data-folder-picker-cancel], [data-folder-picker-confirm], [data-folder-picker-row]",
        ),
      ];
      let minH = Number.POSITIVE_INFINITY;
      let minW = Number.POSITIVE_INFINITY;
      for (const el of touchEls) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        minW = Math.min(minW, r.width);
        minH = Math.min(minH, r.height);
      }
      return {
        docOverflow,
        dlgOverflow,
        inViewport: Boolean(dr && dr.left >= -1 && dr.right <= window.innerWidth + 1),
        minW: Math.round(minW),
        minH: Math.round(minH),
      };
    });
    step(
      "选文件夹框不出横向滚动且长目录名不撑破布局",
      layoutCheck.docOverflow <= 0 && layoutCheck.dlgOverflow <= 1 && layoutCheck.inViewport,
      JSON.stringify(layoutCheck),
    );
    if (size.touch) {
      step(
        "手机选文件夹框触摸目标 >= 44px",
        layoutCheck.minW >= 44 && layoutCheck.minH >= 44,
        `最小 ${layoutCheck.minW}×${layoutCheck.minH}`,
      );
    }

    // 存深浅双主题截图（展示临时目录、长目录名截断、面包屑与底栏）
    await shot("folder-picker-dark");
    await page.emulateMedia({ colorScheme: "light" });
    await settle();
    await shot("folder-picker-light");
    await page.emulateMedia({ colorScheme: "dark" });
    await settle();

    // 进下一层（alpha-project）
    await act(page.locator(`[data-folder-picker-row="${alphaDir}"]`));
    await page.locator(`[data-folder-picker-row="${subDir}"]`).waitFor({ state: "visible", timeout: 8000 });
    await settle();
    const enteredPath = await page.locator("[data-folder-picker-current]").getAttribute("data-folder-picker-current");
    step("点击文件夹进入下一层", enteredPath === alphaDir, enteredPath ?? "无");

    // 进空文件夹查看空状态
    await act(page.locator(`[data-folder-picker-row="${emptyDir}"]`));
    await page.locator("[data-folder-picker-empty]").waitFor({ state: "visible", timeout: 8000 });
    const emptyShown = (await page.locator("[data-folder-picker-empty]").count()) === 1;
    step("空文件夹展示清晰的空状态提示", emptyShown);

    // 回上一层两次回到 tmpRoot
    await act(page.locator("[data-folder-picker-up]"));
    await page.locator(`[data-folder-picker-row="${subDir}"]`).waitFor({ state: "visible", timeout: 8000 });
    await act(page.locator("[data-folder-picker-up]"));
    await page.locator(`[data-folder-picker-row="${betaDir}"]`).waitFor({ state: "visible", timeout: 8000 });
    const backPath = await page.locator("[data-folder-picker-current]").getAttribute("data-folder-picker-current");
    step("点上一层回到父目录", backPath === tmpRoot, backPath ?? "无");

    // 粘贴不存在路径验证错误态与禁用确认钮
    const badPath = path.join(tmpRoot, "does-not-exist-dir");
    await input.fill(badPath);
    await act(page.locator("[data-folder-picker-go]"));
    await page.locator("[data-folder-picker-error]").waitFor({ state: "visible", timeout: 8000 });
    const confirmDisabled = await page.locator("[data-folder-picker-confirm]").isDisabled();
    const errorText = (await page.locator("[data-folder-picker-error]").innerText()).trim();
    step(
      "路径不对时展示错误提示并禁用确认",
      confirmDisabled && errorText.includes("does-not-exist-dir"),
      `disabled=${confirmDisabled}`,
    );

    // 宽档验证 >1000 个子目录的未列全提示与虚拟滚动（DOM 行数远小于 1000）
    if (manyDir) {
      await input.fill(manyDir);
      await act(page.locator("[data-folder-picker-go]"));
      await page.locator("[data-folder-picker-truncated]").waitFor({ state: "visible", timeout: 8000 });
      await settle();
      const renderedRows = await page.locator("[data-folder-picker-row]").count();
      step(
        "超千个文件夹展示未列全提示且虚拟滚动控制 DOM 行数",
        renderedRows > 0 && renderedRows < 60,
        `渲染 ${renderedRows} 行 / 1000 项`,
      );
    }

    // 跳转到 beta-workspace 并点「选择此文件夹」
    await input.fill(betaDir);
    await act(page.locator("[data-folder-picker-go]"));
    await page.locator(`[data-folder-picker-current="${betaDir}"]`).waitFor({ state: "visible", timeout: 8000 });
    await act(page.locator("[data-folder-picker-confirm]"));
    await dialog.waitFor({ state: "hidden", timeout: 8000 });
    await settle();

    const projectScope = size.touch ? page.locator("[data-compact-drawer]") : page.locator("[data-menu-pane]");
    const addedVisible = (await projectScope.getByText("beta-workspace", { exact: true }).count()) >= 1;
    step("选定文件夹后关闭弹窗并在项目清单中新增该项目", addedVisible);

    // 手机档把抽屉关回，保持后续收尾截图干净（限定 aside 内关闭按钮，避免命中底层遮罩）
    if (size.touch) {
      const closeBtn = page.locator('[data-compact-drawer] aside button[aria-label="收起菜单"]');
      if ((await closeBtn.count()) > 0) {
        await act(closeBtn.first());
        await settle();
      }
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}
