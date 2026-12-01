import { createContext, useContext } from "react";
import type { MenuMode } from "../../settings/settings.ts";
import type { HomeItem } from "../home/grid.ts";
import type { WidgetRegistry } from "../home/widgets.ts";

/**
 * dockview 画的面板拿不到 App 的 props，需要的东西从这里取。
 * dockview-react 用 portal 把面板画在同一棵 React 树里，所以 context 能传过去。
 */
export interface ShellContext {
  menuMode: MenuMode;
  toggleMenu(): void;
  openSettings(): void;
  registry: WidgetRegistry;
  homeLayout: readonly HomeItem[];
}

export const Shell = createContext<ShellContext | null>(null);

export function useShell(): ShellContext {
  const shell = useContext(Shell);
  if (!shell) throw new Error("面板画在了外壳外面");
  return shell;
}
