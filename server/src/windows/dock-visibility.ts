/**
 * macOS 程序坞 Dock 图标显隐规则（product.md 第 86 条）：
 * 客户端关闭收缩到灵动岛时隐藏 Dock 图标，打开客户端时恢复显示。
 * 兜底：若灵动岛和顶部菜单栏图标都关掉了，仍保留 Dock 图标，防止用户无法再唤出客户端。
 */
export interface DockVisibilityInput {
  /** 客户端主窗口是否处于打开或打开动画中 */
  clientOpen: boolean;
  /** 灵动岛当前是否实际可见 */
  islandVisible: boolean;
  /** 系统顶部菜单栏图标当前是否显示 */
  menubarVisible: boolean;
  /** 自查模式（--shots）不动程序坞图标 */
  selfCheck: boolean;
}

export function shouldShowDock(state: DockVisibilityInput): boolean {
  if (state.selfCheck) return true;
  if (state.clientOpen) return true;
  if (!state.islandVisible && !state.menubarVisible) return true;
  return false;
}
