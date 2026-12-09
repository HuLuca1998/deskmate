import { ChevronDown, PanelsTopLeft, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { useT } from "../../../i18n/use-t.ts";
import { shell } from "../../../lib/platform.ts";
import { pluginIcon } from "../../../plugins/plugin-icons.ts";
import { workbenchShortcut } from "./shortcuts.ts";
import type { SessionView } from "./views.ts";

/**
 * 对话顶栏右上角的视图开关（docs/adr-023-会话工作台.md §4，product.md 第 114 条）：
 * 放得下的直接排成图标按钮，放不下的收进右端的下拉；下拉末尾是「回到只有对话」。
 * 开着 / 关着 / 悬停三态明显区分：开着带主题强调浅底 + 细描边 + 底部指示短条；
 * 快捷键随运行外壳切换（客户端 ⌘1…⌘9，浏览器 ⌥1…⌥9，不抢浏览器标签页切换）。
 */

/** 最多直接排几个；面板不到这么宽时一个都不排 */
export const INLINE_MAX = 4;
export const INLINE_MIN_WIDTH = 560;

interface BarProps {
  views: readonly SessionView[];
  open: ReadonlySet<string>;
  /** 直接排出来几个 */
  inline: number;
  onToggle(key: string): void;
  onReset(): void;
}

export function WorkbenchBar({ views, open, inline, onToggle, onReset }: BarProps) {
  const { t } = useT();
  if (views.length === 0) return null;
  const shown = views.slice(0, inline);
  const rest = views.slice(inline);
  const anyOpen = open.size > 0;
  const anyRestOpen = rest.some((v) => open.has(v.key));

  return (
    <div data-workbench-bar="" className="flex shrink-0 items-center gap-0.5">
      {shown.map((view, index) => {
        const Icon = pluginIcon(view.icon);
        const name = t(view.titleKey);
        const hint = workbenchShortcut(index, shell)?.label;
        const on = open.has(view.key);
        return (
          <Button
            key={view.key}
            variant="ghost"
            size="icon-sm"
            data-view-toggle={view.key}
            data-view-open={on ? "true" : "false"}
            title={[name, hint].filter(Boolean).join("  ")}
            aria-label={name}
            aria-pressed={on}
            onClick={() => onToggle(view.key)}
            className={cn(
              "relative",
              on
                ? "bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border hover:bg-primary-hover hover:text-primary-text"
                : "text-muted-foreground hover:bg-secondary hover:text-foreground",
            )}
          >
            <Icon />
            {on ? (
              <i
                aria-hidden
                className="pointer-events-none absolute bottom-0.5 left-1/2 h-0.5 w-3 -translate-x-1/2 rounded-full bg-primary"
              />
            ) : null}
          </Button>
        );
      })}
      {rest.length > 0 || anyOpen ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="sm"
                title={t("chat:workbench.more")}
                aria-label={t("chat:workbench.more")}
                className={cn(
                  "gap-0.5 px-1.5 tabular-nums",
                  anyRestOpen
                    ? "bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border hover:bg-primary-hover hover:text-primary-text"
                    : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                )}
              />
            }
          >
            {rest.length > 0 ? <ChevronDown className="size-3.5" /> : <PanelsTopLeft className="size-3.5" />}
            {rest.length > 0 ? <span className="text-caption font-medium">{rest.length}</span> : null}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-48">
            {rest.map((view, index) => {
              const Icon = pluginIcon(view.icon);
              const hint = workbenchShortcut(inline + index, shell)?.label;
              return (
                <DropdownMenuCheckboxItem
                  key={view.key}
                  checked={open.has(view.key)}
                  onCheckedChange={() => onToggle(view.key)}
                  className="gap-2"
                >
                  <Icon className="size-3.5 shrink-0 opacity-80" />
                  <span className="flex-1 truncate">{t(view.titleKey)}</span>
                  {hint ? <span className="font-mono text-2xs text-muted-foreground">{hint}</span> : null}
                </DropdownMenuCheckboxItem>
              );
            })}
            {rest.length > 0 && anyOpen ? <DropdownMenuSeparator /> : null}
            {anyOpen ? (
              <DropdownMenuItem onClick={onReset} className="gap-2">
                <RotateCcw className="size-3.5 opacity-80" />
                <span>{t("chat:workbench.reset")}</span>
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}
