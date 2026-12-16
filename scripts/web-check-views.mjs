/**
 * 无头自查里开关对话工作台的一个视图（product.md 第 145 条 2026-12-16，参照 Claude 客户端）：
 * 顶栏只有一个工作台开关；开着视图时从标题栏的「+」里勾上 / 勾掉，什么都没开时点开关摆出启动清单、从清单里点。
 * 手机上没有开关，点顶上的页签（`[data-workbench-tab]`）——那个各脚本自己处理。
 *
 * which：{ key: "插件/视图" } 或 { label: "文件" }（按名字开头匹配）。回 false 是哪都找不到。
 */
export async function toggleView(page, which, { tap = (loc) => loc.click(), settle = () => page.waitForTimeout(400) } = {}) {
  const match = (selector, keyAttr) =>
    which.key
      ? page.locator(`${selector}[${keyAttr}="${which.key}"]`).first()
      : page.locator(selector).filter({ hasText: new RegExp(`^\\s*${which.label}`) }).first();

  const picker = page.locator("[data-view-picker]:visible");
  if ((await picker.count()) === 0) {
    const toggle = page.locator("[data-workbench-toggle]:visible").first();
    if ((await toggle.count()) === 0) return false;
    await tap(toggle);
    await settle();
  }
  const launcher = page.locator("[data-workbench-launcher] [data-launcher-item]");
  if ((await launcher.count()) > 0) {
    const item = match("[data-workbench-launcher] [data-launcher-item]", "data-launcher-item");
    if ((await item.count()) === 0) return false;
    await tap(item);
    await settle();
    return true;
  }
  await tap(page.locator("[data-view-picker]:visible").first());
  await settle();
  const item = match('[role="menuitemcheckbox"]', "data-view-menu");
  const shown = await item.waitFor({ timeout: 3000 }).then(
    () => true,
    () => false,
  );
  if (shown) await tap(item);
  await settle();
  // 勾选项点了菜单可能不收：收起来，别挡着下一次
  if ((await page.locator('[data-slot="dropdown-menu-content"]').count()) > 0) await page.keyboard.press("Escape");
  return shown;
}
