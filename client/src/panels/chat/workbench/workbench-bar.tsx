import { ChevronDown, PanelsTopLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useT } from "../../../i18n/use-t.ts";
import { pluginIcon } from "../../../plugins/plugin-icons.ts";
import type { SessionView } from "./views.ts";

/**
 * 对话顶栏右上角的视图开关（docs/adr-023-会话工作台.md §4，product.md 第 114 条）：
 * 放得下的直接排成图标按钮，放不下的收进右端的下拉；下拉末尾是「回到只有对话」。
 */

/** 最多直接排几个；面板不到这么宽时一个都不排 */
export const INLINE_MAX = 4;
export const INLINE_MIN_WIDTH = 560;

/** 第 n 个视图的快捷键提示（⌘1…⌘9），再往后没有 */
const shortcut = (index: number) => (index < 9 ? `⌘${index + 1}` : "");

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
  return (
    <div data-workbench-bar className="flex shrink-0 items-center gap-0.5">
      {shown.map((view, index) => {
        const Icon = pluginIcon(view.icon);
        const name = t(view.titleKey);
        const on = open.has(view.key);
        return (
          <Button
            key={view.key}
            variant={on ? "secondary" : "ghost"}
            size="icon-sm"
            title={[name, shortcut(index)].filter(Boolean).join("  ")}
            aria-label={name}
            aria-pressed={on}
            onClick={() => onToggle(view.key)}
            className={on ? "text-foreground" : "text-muted-foreground"}
          >
            <Icon />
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
                className="gap-0.5 px-1.5 text-muted-foreground tabular-nums"
              />
            }
          >
            {rest.length > 0 ? <ChevronDown /> : <PanelsTopLeft />}
            {rest.length > 0 ? <span className="text-caption">{rest.length}</span> : null}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-44">
            {rest.map((view, index) => {
              const Icon = pluginIcon(view.icon);
              return (
                <DropdownMenuCheckboxItem
                  key={view.key}
                  checked={open.has(view.key)}
                  onCheckedChange={() => onToggle(view.key)}
                >
                  <Icon className="size-3.5 opacity-80" />
                  <span className="flex-1">{t(view.titleKey)}</span>
                  <span className="text-caption text-muted-foreground">{shortcut(inline + index)}</span>
                </DropdownMenuCheckboxItem>
              );
            })}
            {rest.length > 0 && anyOpen ? <DropdownMenuSeparator /> : null}
            {anyOpen ? <DropdownMenuItem onClick={onReset}>{t("chat:workbench.reset")}</DropdownMenuItem> : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}
