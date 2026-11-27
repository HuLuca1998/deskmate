/**
 * 界面上的动作一律用图标按钮，不用文字按钮（用户 2026-11-27 定）。
 * 图标是内联 SVG，24 格、描边 1.8，颜色跟随文字色。
 */
const ICON_PATHS = {
  /** 打开客户端：一个带标题栏的窗口 */
  app: '<rect x="3.5" y="4.5" width="17" height="15" rx="3.2"/><path d="M3.5 9.5h17"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  eye: '<path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  /** 收回灵动岛：向上收拢 */
  collapse: '<path d="M7 14.5l5-5 5 5"/><path d="M8 5.5h8"/>',
  /** 退出测试：电源 */
  power: '<path d="M12 4v8"/><path d="M7.2 7.2a7 7 0 1 0 9.6 0"/>',
} as const;

type IconName = keyof typeof ICON_PATHS;

function icon(name: IconName): string {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name]}</svg>`;
}

/** 图标按钮：没有文字，用途写在悬停提示和无障碍标签里 */
// biome-ignore lint/correctness/noUnusedVariables: 全局函数，由各页面脚本调用
function iconButton(name: IconName, label: string, action: string): string {
  return `<button type="button" class="icon-btn" data-action="${action}" title="${label}" aria-label="${label}">${icon(name)}</button>`;
}

// biome-ignore lint/correctness/noUnusedVariables: 全局函数，由各页面脚本调用
function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
