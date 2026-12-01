/**
 * 图标的路径表：24 格、描边 1.8 的内联 SVG。界面上的动作一律用图标按钮（product.md 第 23 条）。
 * 单独成文件，是为了纯逻辑那一侧（设置项的数据）也能引用图标名而不碰 JSX。
 */
export const PATHS = {
  home: '<path d="M4.5 11.2 12 4.5l7.5 6.7"/><path d="M6.5 10v9.5h11V10"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  reset: '<path d="M5 12a7 7 0 1 0 2.3-5.2"/><path d="M5 5v4h4"/>',
  /** 外观 */
  look: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 0 0 16z" fill="currentColor"/>',
  /** 关于 */
  info: '<circle cx="12" cy="12" r="8"/><path d="M12 11v5M12 8.2h.01"/>',
  moon: '<path d="M19.5 14.2A8 8 0 0 1 9.8 4.5a8 8 0 1 0 9.7 9.7z"/>',
  sun: '<circle cx="12" cy="12" r="3.6"/><path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M6 6l1.4 1.4M16.6 16.6 18 18M6 18l1.4-1.4M16.6 7.4 18 6"/>',
  /** 切换菜单：一个带侧栏的窗口 */
  sidebar:
    '<rect x="3.5" y="5" width="17" height="14" rx="3"/><path d="M9 5v14"/>',
  /** 设置：三条滑杆 */
  settings:
    '<path d="M4.5 7h8M16.5 7h3M4.5 12h3M11.5 12h8M4.5 17h9M17.5 17h2"/><circle cx="14.5" cy="7" r="2"/><circle cx="9.5" cy="12" r="2"/><circle cx="15.5" cy="17" r="2"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M15.5 15.5 20 20"/>',
  /** 菜单的三档：图标加文字、只有图标、隐藏 */
  menuFull:
    '<rect x="3.5" y="5" width="17" height="14" rx="3"/><path d="M11 5v14"/><path d="M6 9h2.5M6 12h2.5M6 15h2.5"/>',
  menuIcons:
    '<rect x="3.5" y="5" width="17" height="14" rx="3"/><path d="M8 5v14"/>',
  menuHidden: '<rect x="3.5" y="5" width="17" height="14" rx="3"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
  spark:
    '<path d="M12 3.5l1.9 5.6 5.6 1.9-5.6 1.9L12 18.5l-1.9-5.6L4.5 11l5.6-1.9L12 3.5z"/>',
  /** 检查更新：向下的箭头落进托盘 */
  download:
    '<path d="M12 4.5v10M7.5 10.5 12 15l4.5-4.5"/><path d="M5 17.5v1a1.5 1.5 0 0 0 1.5 1.5h11a1.5 1.5 0 0 0 1.5-1.5v-1"/>',
  /** 更新并重启 */
  restart: '<path d="M19 12a7 7 0 1 1-2.3-5.2"/><path d="M19 5v4h-4"/>',
  pause: '<path d="M9 6.5v11M15 6.5v11"/>',
  play: '<path d="M8.5 6v12l9.5-6z"/>',
  trash: '<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/>',
} as const;

export type IconName = keyof typeof PATHS;

export function isIconName(name: string): name is IconName {
  return name in PATHS;
}
