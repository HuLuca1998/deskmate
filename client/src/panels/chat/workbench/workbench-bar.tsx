import { PanelRight, Plus } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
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
 * 工作台的入口（product.md 第 145 条 2026-12-16，参照 Claude 客户端）：
 * - 对话顶栏右上角只留一个开关，收起 / 打开整个工作台（打开时回到上次开着的视图，第一次开环境信息）；
 * - 要开别的视图，点视图标题栏上的「+」，一行一个，开着的打勾，带快捷键（客户端 ⌘1…⌘9，浏览器 ⌥1…⌥9）。
 * 开启态用全应用唯一的选中表达（bg-primary-soft + text-primary-text + ring-primary-border）。
 */

const ON =
  "bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border hover:bg-primary-hover hover:text-primary-text";
const OFF = "text-muted-foreground hover:bg-secondary hover:text-foreground";

/** 要主人留意的事（目标等你认可 / 已停下）：开关和手机页签上挂一个状态点 */
export type Attention = "claimed" | "blocked";
export const ATTENTION_DOT: Record<Attention, string> = { claimed: "bg-primary", blocked: "bg-warn" };

export function WorkbenchToggle({
  open,
  attention,
  onToggle,
}: {
  open: boolean;
  attention?: Attention;
  onToggle(): void;
}) {
  const { t } = useT();
  const base = t(open ? "chat:workbench.hide" : "chat:workbench.show");
  const label = attention
    ? t("chat:workbench.attention", { base, status: t(`dispatch:goal.status.${attention}`) })
    : base;
  return (
    <Tip label={label} side="bottom">
      <Button
        variant="ghost"
        size="icon-sm"
        data-workbench-toggle=""
        aria-label={label}
        aria-pressed={open}
        onClick={onToggle}
        data-attention={attention}
        className={cn("dm-touch-target relative shrink-0 rounded-md", open ? ON : OFF)}
      >
        <PanelRight />
        {attention ? (
          <span
            aria-hidden
            className={cn(
              "absolute top-1 right-1 size-1.5 rounded-full ring-2 ring-background",
              ATTENTION_DOT[attention],
            )}
          />
        ) : null}
      </Button>
    </Tip>
  );
}

/** 视图标题栏上的「+」：列出这个对话能开的全部视图 */
export function ViewPicker({
  views,
  isOpen,
  onPick,
}: {
  views: readonly SessionView[];
  isOpen(key: string): boolean;
  onPick(key: string): void;
}) {
  const { t } = useT();
  const [menuOpen, setMenuOpen] = useState(false);
  const label = t("chat:workbench.add");
  return (
    <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
      <Tip label={label} side="bottom" disabled={menuOpen}>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              data-view-picker=""
              aria-label={label}
              onPointerDown={(event) => event.stopPropagation()}
              className={cn(
                "dm-touch-target size-6 rounded-sm text-muted-foreground hover:bg-secondary hover:text-foreground",
                menuOpen && "bg-secondary text-foreground",
              )}
            />
          }
        >
          <Plus className="size-3.5" />
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent align="end" sideOffset={6} className="w-auto min-w-48">
        {views.map((view, index) => {
          const Icon = pluginIcon(view.icon);
          const hint = workbenchShortcut(index, shell)?.label;
          return (
            <DropdownMenuCheckboxItem
              key={view.key}
              data-view-menu={view.key}
              checked={isOpen(view.key)}
              onCheckedChange={() => onPick(view.key)}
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
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
