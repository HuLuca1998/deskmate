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
  /** 固定展开：图钉 */
  pin: '<path d="M9 4h6l-1 6 3 3H7l3-3-1-6z"/><path d="M12 13v7"/>',
  /** 已钉住：实心图钉 */
  pinSolid:
    '<path d="M9 4h6l-1 6 3 3H7l3-3-1-6z" fill="currentColor"/><path d="M12 13v7"/>',
  /** 发送：向上的箭矢 */
  send: '<path d="M12 18.5V6M6.5 11.5 12 6l5.5 5.5"/>',
  /** 关于：圆圈信息 */
  info: '<circle cx="12" cy="12" r="8"/><path d="M12 11v5M12 8.2h.01"/>',
  /** 灵动岛：屏幕顶部的胶囊 */
  island:
    '<rect x="3.5" y="5" width="17" height="14" rx="3"/><path d="M8.5 5h7v2.4a1.6 1.6 0 0 1-1.6 1.6h-3.8a1.6 1.6 0 0 1-1.6-1.6V5z" fill="currentColor"/>',
  /** 组件库：四格加一格突出 */
  widgets:
    '<rect x="4" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8"/><path d="M16.75 13.5v6.5M13.5 16.75h6.5"/>',
  trash: '<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/>',
  /** 恢复默认 */
  reset: '<path d="M5 12a7 7 0 1 0 2.3-5.2"/><path d="M5 5v4h4"/>',
  /** 布局页 */
  grid: '<rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/>',
  /** 外观页 */
  look: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 0 0 16z" fill="currentColor"/>',
  minus: '<path d="M6 12h12"/>',
  plus: '<path d="M6 12h12M12 6v12"/>',
  moon: '<path d="M19.5 14.2A8 8 0 0 1 9.8 4.5a8 8 0 1 0 9.7 9.7z"/>',
  spark:
    '<path d="M12 3.5l1.9 5.6 5.6 1.9-5.6 1.9L12 18.5l-1.9-5.6L4.5 11l5.6-1.9L12 3.5z"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15l1.5-2z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  calendar:
    '<rect x="4" y="5.5" width="16" height="14" rx="2.8"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>',
  mail: '<rect x="3.5" y="5.5" width="17" height="13" rx="2.8"/><path d="M4.5 8l7.5 5.5L19.5 8"/>',
  home: '<path d="M4.5 11.2 12 4.5l7.5 6.7"/><path d="M6.5 10v9.5h11V10"/>',
  chat: '<path d="M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5h-6.5l-4 3.5v-3.5H5A1.5 1.5 0 0 1 3.5 15V7A1.5 1.5 0 0 1 5 5.5z"/>',
  list: '<path d="M9.5 7h10M9.5 12h10M9.5 17h10"/><path d="M4.5 7h.01M4.5 12h.01M4.5 17h.01"/>',
  users:
    '<circle cx="9" cy="9" r="3.2"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><path d="M15.5 6.2a3.2 3.2 0 0 1 0 5.6M17 14.2a5.5 5.5 0 0 1 3.5 4.8"/>',
  issue:
    '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/>',
  gauge: '<path d="M4.5 16a7.5 7.5 0 1 1 15 0"/><path d="M12 16l3.5-5"/>',
  /** 保持在线：太阳 */
  awake:
    '<circle cx="12" cy="12" r="3.6"/><path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M6 6l1.4 1.4M16.6 16.6 18 18M6 18l1.4-1.4M16.6 7.4 18 6"/>',
  /** 收起、展开菜单：一个带侧栏的窗口 */
  sidebar:
    '<rect x="3.5" y="5" width="17" height="14" rx="3"/><path d="M9 5v14"/>',
  /** 拖动把手：六个点 */
  grip: '<path d="M9 6.5h.01M15 6.5h.01M9 12h.01M15 12h.01M9 17.5h.01M15 17.5h.01"/>',
  /** 设置：三条滑杆 */
  settings:
    '<path d="M4.5 7h8M16.5 7h3M4.5 12h3M11.5 12h8M4.5 17h9M17.5 17h2"/><circle cx="14.5" cy="7" r="2"/><circle cx="9.5" cy="12" r="2"/><circle cx="15.5" cy="17" r="2"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M15.5 15.5 20 20"/>',
  /** 菜单的三档：图标加文字、只有图标、消失 */
  menuFull:
    '<rect x="3.5" y="5" width="17" height="14" rx="3"/><path d="M11 5v14"/><path d="M6 9h2.5M6 12h2.5M6 15h2.5"/>',
  menuIcons:
    '<rect x="3.5" y="5" width="17" height="14" rx="3"/><path d="M8 5v14"/>',
  menuHidden: '<rect x="3.5" y="5" width="17" height="14" rx="3"/>',
  /** 编辑：一支笔 */
  edit: '<path d="M5 19l1-4L16.5 4.5l3 3L9 18l-4 1z"/><path d="M14.5 6.5l3 3"/>',
  pr: '<circle cx="6.5" cy="6" r="2.2"/><circle cx="6.5" cy="18" r="2.2"/><circle cx="17.5" cy="18" r="2.2"/><path d="M6.5 8.2v7.6M17.5 15.8V10a3 3 0 0 0-3-3h-2"/><path d="M13.7 4.8 11.5 7l2.2 2.2"/>',
} as const;

type IconName = keyof typeof ICON_PATHS;

function icon(name: IconName): string {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name]}</svg>`;
}

/** 模块库里的图标名是普通字符串，认不出来的就画成一个勾 */
// biome-ignore lint/correctness/noUnusedVariables: 全局函数，由各页面脚本调用
function iconByName(name: string): string {
  return icon(name in ICON_PATHS ? (name as IconName) : "check");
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
