import { shell, topbarFixedEnd } from "../../lib/platform.ts";

/**
 * 每次版面变动后给各个分组做记号，样式按记号走（dock.css）：
 * - data-menu：菜单所在的那一组（不要标签栏，不铺面板底色）
 * - data-top：贴着窗口上沿的那一排，标签栏兼做标题栏，空白处能拖窗口
 * - data-lead：其中左边缘落在顶部栏固定按钮（红绿灯 + 切换菜单）底下的那一组（菜单变窄或隐藏后才有），
 *   标签往右让开；按钮本身固定不动（product.md 第 56 条）
 * - data-enter-group、--enter-i：入场动画的记号和先后顺序（从左到右、从上到下，index.css）
 */
/** 外壳自己的分组：对话面板里工作台的那些分组（adr-023）是里层的，不归这里管 */
const shellGroups = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>(".dv-groupview")].filter((el) => el.closest("[data-workbench]") === null);

export function markGroups(root: HTMLElement): void {
  const origin = root.getBoundingClientRect();
  const groups = shellGroups(root)
    .map((el) => ({ el, rect: el.getBoundingClientRect() }))
    .filter(({ rect }) => rect.width > 0)
    .sort((a, b) => a.rect.left - b.rect.left || a.rect.top - b.rect.top);
  const fixedEnd = topbarFixedEnd(shell);
  groups.forEach(({ el, rect }, index) => {
    const left = rect.left - origin.left;
    const top = rect.top - origin.top < 12;
    const menu = el.querySelector("[data-menu-pane]") !== null;
    el.toggleAttribute("data-menu", menu);
    el.toggleAttribute("data-top", top);
    const lead = !menu && top && left < fixedEnd;
    el.toggleAttribute("data-lead", lead);
    if (lead) el.style.setProperty("--lead-pad", `${fixedEnd - left}px`);
    else el.style.removeProperty("--lead-pad");
    el.setAttribute("data-enter-group", "");
    el.style.setProperty("--enter-i", String(index));
  });
}

/**
 * 菜单换档的每一帧用：只改「紧挨着菜单右边、贴顶的那些分组」让开多少，只写不读。
 * 菜单这一帧有多宽是动画自己算的，用不着去量（每帧量位置会逼浏览器当场重排）。
 * 哪些分组紧挨着菜单，在动画开始前量一次（neighbours）。
 */
export function menuNeighbours(root: HTMLElement): HTMLElement[] {
  const origin = root.getBoundingClientRect();
  const groups = shellGroups(root);
  const menu = groups.find((el) => el.querySelector("[data-menu-pane]") !== null);
  const edge = menu ? menu.getBoundingClientRect().right : origin.left;
  return groups.filter((el) => {
    if (el === menu) return false;
    const rect = el.getBoundingClientRect();
    return rect.top - origin.top < 12 && Math.abs(rect.left - edge) <= 2;
  });
}

export function shiftLeads(groups: readonly HTMLElement[], menuWidth: number): void {
  // 菜单右边是 1 像素的缝，紧挨着的那组从 menuWidth + 1 开始
  const pad = Math.max(0, topbarFixedEnd(shell) - (menuWidth + 1));
  for (const el of groups) {
    el.toggleAttribute("data-lead", pad > 0);
    el.style.setProperty("--lead-pad", `${pad}px`);
  }
}
