import { PanelsTopLeft, RotateCcw } from "lucide-react";
import { useState } from "react";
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
import { Tip } from "../../../components/tooltip.tsx";
import { useT } from "../../../i18n/use-t.ts";
import { shell } from "../../../lib/platform.ts";
import { pluginIcon } from "../../../plugins/plugin-icons.ts";
import { workbenchShortcut } from "./shortcuts.ts";
import type { SessionView } from "./views.ts";

/**
 * 对话顶栏右上角的视图开关（docs/adr-023-会话工作台.md §4，product.md 第 114 条，06-ui §5）：
 * 放得下的直接排成统一 28px 圆角矩形图标按钮，放不下的收进右端同形态的「更多视图」下拉；下拉末尾是「回到只有对话」。
 * 开启态使用全应用唯一选中表达（bg-primary-soft + text-primary-text + ring-primary-border）；
 * 快捷键随运行外壳切换（客户端 ⌘1…⌘9，浏览器 ⌥1…⌥9）并在悬停提示与下拉中清晰展示。
 */

/** 最多直接排几个（保留核心三视图直出，其余收进更多下拉以控顶栏图标数）；面板不到门槛宽时全收进下拉 */
export const INLINE_MAX = 3;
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
  const [menuOpen, setMenuOpen] = useState(false);
  if (views.length === 0) return null;
  const shown = views.slice(0, inline);
  const rest = views.slice(inline);
  const anyOpen = open.size > 0;
  const anyRestOpen = rest.some((v) => open.has(v.key));
  const moreLabel = t("chat:workbench.more");

  return (
    <div data-workbench-bar="" className="flex shrink-0 items-center gap-0.5">
      {shown.map((view, index) => {
        const Icon = pluginIcon(view.icon);
        const name = t(view.titleKey);
        const hint = workbenchShortcut(index, shell)?.label;
        const on = open.has(view.key);
        return (
          <Tip key={view.key} label={name} shortcut={hint} side="bottom">
            <Button
              variant="ghost"
              size="icon-sm"
              data-view-toggle={view.key}
              data-view-open={on ? "true" : "false"}
              aria-label={name}
              aria-pressed={on}
              onClick={() => onToggle(view.key)}
              className={cn(
                "dm-touch-target rounded-md",
                on
                  ? "bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border hover:bg-primary-hover hover:text-primary-text"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground",
              )}
            >
              <Icon />
            </Button>
          </Tip>
        );
      })}
      {rest.length > 0 || anyOpen ? (
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <Tip label={moreLabel} side="bottom" disabled={menuOpen}>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size={rest.length > 0 ? "sm" : "icon-sm"}
                  aria-label={moreLabel}
                  className={cn(
                    "dm-touch-target h-7 rounded-md tabular-nums",
                    rest.length > 0 && "gap-1 px-1.5",
                    anyRestOpen || menuOpen
                      ? "bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border hover:bg-primary-hover hover:text-primary-text"
                      : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                  )}
                />
              }
            >
              <PanelsTopLeft className="size-4" />
              {rest.length > 0 ? (
                <span className="rounded-sm bg-secondary/90 px-1 font-mono text-2xs leading-tight font-medium text-foreground/85 ring-1 ring-inset ring-border">
                  +{rest.length}
                </span>
              ) : null}
            </DropdownMenuTrigger>
          </Tip>
          <DropdownMenuContent align="end" sideOffset={6} className="w-auto min-w-48">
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
                  {hint ? (
                    <kbd className="inline-flex h-4.5 shrink-0 items-center rounded-sm bg-secondary px-1.5 font-mono text-caption leading-none text-muted-foreground ring-1 ring-inset ring-border">
                      {hint}
                    </kbd>
                  ) : null}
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
