/**
 * 无头自查里开关对话工作台的一个视图（product.md 第 145 条 2026-12-16）：
 * 点顶栏的工作台按钮直接弹出全部视图的下拉菜单，勾上 / 勾掉对应一项。
 *
 * which：{ key: "插件/视图" } 或 { label: "文件" }（按名字开头匹配）。回 false 是哪都找不到。
 */
export async function toggleView(page, which, { tap = (loc) => loc.click(), settle = () => page.waitForTimeout(400) } = {}) {
  const match = (selector, keyAttr) =>
    which.key
      ? page.locator(`${selector}[${keyAttr}="${which.key}"]`).first()
      : page.locator(selector).filter({ hasText: new RegExp(`^\\s*${which.label}`) }).first();

  const toggle = page.locator("[data-workbench-toggle]:visible").first();
  if ((await toggle.count()) === 0) return false;
  await tap(toggle);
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
