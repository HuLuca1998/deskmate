import { createContext, type ReactNode, useContext } from "react";
import type { SessionView } from "./views.ts";

/**
 * 工作台递给里面各块的东西（dockview 用 portal 把面板画在同一棵 React 树里，经上下文递进去）：
 * 对话内容、能开的视图、开关和关闭的动作。启动清单、标题栏的「+」都从这里取。
 */
export interface WorkbenchScope {
  session: string;
  project: string;
  views: ReadonlyMap<string, SessionView>;
  /** 列进「+」和启动清单的视图（不含启动清单自己） */
  list: readonly SessionView[];
  chat: ReactNode;
  /** instant：不播淡出马上关（启动清单换成别的视图时，别让它占着位置影响新视图停哪） */
  close(key: string, instant?: boolean): void;
  /** 开着就关，关着就开回它自己的停靠边 */
  pick(key: string): void;
}

export const Scope = createContext<WorkbenchScope | null>(null);

export const useWorkbenchScope = () => useContext(Scope);
