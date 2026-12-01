import { LIGHTS_END } from "./menu.ts";

/**
 * 每次版面变动后给各个分组做记号，样式按记号走（dock.css）：
 * - data-menu：菜单所在的那一组（不要标签栏，不铺面板底色）
 * - data-top：贴着窗口上沿的那一排，标签栏兼做标题栏，空白处能拖窗口
 * - data-lead：其中左边缘落在红绿灯底下的那一组（菜单变窄或隐藏后才有），
 *   标签往右让开红绿灯，最前面显示切换菜单的按钮
 * - --g：入场的先后顺序（从左到右、从上到下）
 */
export function markGroups(root: HTMLElement): void {
  const origin = root.getBoundingClientRect();
  const groups = [...root.querySelectorAll<HTMLElement>(".dv-groupview")]
    .map((el) => ({ el, rect: el.getBoundingClientRect() }))
    .filter(({ rect }) => rect.width > 0)
    .sort((a, b) => a.rect.left - b.rect.left || a.rect.top - b.rect.top);
  groups.forEach(({ el, rect }, index) => {
    const left = rect.left - origin.left;
    const top = rect.top - origin.top < 12;
    const menu = el.querySelector(".pane-menu") !== null;
    el.toggleAttribute("data-menu", menu);
    el.toggleAttribute("data-top", top);
    const lead = !menu && top && left < LIGHTS_END;
    el.toggleAttribute("data-lead", lead);
    if (lead) el.style.setProperty("--lead-pad", `${LIGHTS_END - left}px`);
    else el.style.removeProperty("--lead-pad");
    el.style.setProperty("--g", String(index));
  });
}
