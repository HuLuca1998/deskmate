import { useT } from "../../../i18n/use-t.ts";
import { shell } from "../../../lib/platform.ts";
import { pluginIcon } from "../../../plugins/plugin-icons.ts";
import { useWorkbenchScope } from "./scope.ts";
import { workbenchShortcut } from "./shortcuts.ts";
import { LAUNCHER_VIEW } from "./views.ts";

/**
 * 启动清单（product.md 第 145 条 2026-12-16，参照 Claude 客户端空侧栏）：工作台开关打开、又没记住上次开着什么时摆出来。
 * 一行一个视图，带快捷键；点一个就在它自己的停靠边开、清单收掉。
 */
export function LauncherPane() {
  const { t } = useT();
  const scope = useWorkbenchScope();
  if (!scope) return null;
  return (
    <div data-workbench-launcher="" className="flex h-full items-center justify-center overflow-y-auto p-4">
      <ul className="m-0 flex w-full max-w-60 list-none flex-col gap-0.5 p-0">
        {scope.list.map((view, index) => {
          const Icon = pluginIcon(view.icon);
          const hint = workbenchShortcut(index, shell)?.label;
          return (
            <li key={view.key}>
              <button
                type="button"
                data-launcher-item={view.key}
                onClick={() => {
                  scope.close(LAUNCHER_VIEW.key, true);
                  scope.pick(view.key);
                }}
                className="dm-press-row flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-xs text-foreground outline-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{t(view.titleKey)}</span>
                {hint ? <kbd className="shrink-0 font-mono text-caption text-muted-foreground">{hint}</kbd> : null}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
