import { createContext, type ReactNode, useContext } from "react";
import type { SessionView } from "./views.ts";

/**
 * 工作台递给里面各块的东西（dockview 用 portal 把面板画在同一棵 React 树里，经上下文递进去）：
 * 对话内容、能开的视图、关闭的动作。视图标题栏的关闭按钮从这里取。
 */
export interface WorkbenchScope {
  session: string;
  project: string;
  views: ReadonlyMap<string, SessionView>;
  chat: ReactNode;
  close(key: string): void;
}

export const Scope = createContext<WorkbenchScope | null>(null);

export const useWorkbenchScope = () => useContext(Scope);
