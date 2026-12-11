import { createContext, useContext } from "react";
import type { AppInfo } from "../../../../server/src/contract/checks.ts";
import type { OpenRequest } from "../../../../server/src/contract/open.ts";
import type { Settings } from "../../../../server/src/contract/settings.ts";
import type { Pins } from "../../hooks/use-pins.ts";
import type { HomeItem } from "../../panels/home/grid.ts";
import type { HomeEdit } from "../../panels/home/home-panel.tsx";
import type { WidgetRegistry } from "../../widgets/registry.ts";
import type { OpenResult } from "./open-service.ts";

/**
 * dockview 画的面板拿不到 App 的 props，需要的东西从这里取。
 * dockview-react 用 portal 把面板画在同一棵 React 树里，所以 context 能传过去。
 */
export interface ShellContext {
  settings: Settings;
  patch(patch: unknown): void;
  toggleMenu(): void;
  /** 打开设置；给了分类就停在那一页 */
  openSettings(tab?: string): void;
  /** 主人是谁、哪一版；还没取到是 undefined */
  appInfo: AppInfo | undefined;
  /** 推送流连着没有：左下角显示「已连接」还是「没连上」 */
  connected: boolean;
  registry: WidgetRegistry;
  homeLayout: readonly HomeItem[];
  /** 首页的编辑：进出编辑、存摆法 */
  homeEdit: HomeEdit;
  /** 固定到桌面的面板（product.md 第 59 条） */
  pins: Pins;
  /**
   * 「打开」中介（adr-022）：对话里点文件、agent 碰到文件都从这里交出去，谁来显示由宿主挑。
   * 没有插件能处理时由外壳提示主人（follow 不提示）。
   */
  openTarget(request: OpenRequest): OpenResult | undefined;
  /** 打开或切到某个面板（如任务面板里点开子对话 chat:<id>） */
  openPanel(id: string): void;
}

export const Shell = createContext<ShellContext | null>(null);

/**
 * 「打开」单独一个上下文：它的值是稳定的函数。只要这一个动作的（对话面板）订这里，
 * 外壳上下文每次 App 重画都是新对象，订它的都会跟着重画。
 */
export const OpenTarget = createContext<ShellContext["openTarget"]>(() => undefined);
export const useOpenTarget = () => useContext(OpenTarget);

/** 稳定的开面板函数：给任务面板、调用记录等点开子对话用 */
export const OpenPanel = createContext<ShellContext["openPanel"]>(() => {});
export const useOpenPanel = () => useContext(OpenPanel);

export function useShell(): ShellContext {
  const shell = useContext(Shell);
  if (!shell) throw new Error("useShell() called outside <Shell.Provider>");
  return shell;
}
