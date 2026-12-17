import { PanelRight } from "lucide-react";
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
 * 工作台的入口（product.md 第 145 条 2026-12-16）：
 * - 对话顶栏右上角只留一个按钮，点击直接展开全部视图的下拉清单（一行一个，开着的打勾，带快捷键）；
 * - 视图面板标题栏不再放「+」按钮。
 * 开启态用全应用唯一的选中表达（bg-primary-soft + text-primary-text + ring-primary-border）。
 */

const ON =
  "bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border hover:bg-primary-hover hover:text-primary-text";
const OFF = "text-muted-foreground hover:bg-secondary hover:text-foreground";

/** 要主人留意的事（目标等你认可 / 已停下）：工作台按钮上挂一个状态点 */
type Attention = "claimed" | "blocked";
const ATTENTION_DOT: Record<Attention, string> = { claimed: "bg-primary", blocked: "bg-warn" };

function ViewMenuContent({
  views,
  isOpen,
  attention,
  onPick,
}: {
  views: readonly SessionView[];
  isOpen(key: string): boolean;
  attention?: Attention;
  onPick(key: string): void;
}) {
  const { t } = useT();
  return (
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
            {/* 按钮上的状态点说的是目标：菜单里同样标在目标这一项，打开就知道该点哪个 */}
            {attention && view.builtin === "goal" ? (
              <span
                data-view-attention={attention}
                className={cn("size-1.5 shrink-0 rounded-full", ATTENTION_DOT[attention])}
              >
                <span className="sr-only">{t(`dispatch:goal.status.${attention}`)}</span>
              </span>
            ) : null}
            {hint ? (
              <kbd className="inline-flex h-4.5 shrink-0 items-center rounded-sm bg-secondary px-1.5 font-mono text-caption leading-none text-muted-foreground ring-1 ring-inset ring-border">
                {hint}
              </kbd>
            ) : null}
          </DropdownMenuCheckboxItem>
        );
      })}
    </DropdownMenuContent>
  );
}

export function WorkbenchToggle({
  views,
  open,
  attention,
  onPick,
}: {
  views: readonly SessionView[];
  open: ReadonlySet<string>;
  attention?: Attention;
  onPick(key: string): void;
}) {
  const { t } = useT();
  const [menuOpen, setMenuOpen] = useState(false);
  const base = t("chat:workbench.add");
  const label = attention
    ? t("chat:workbench.attention", { base, status: t(`dispatch:goal.status.${attention}`) })
    : base;
  const active = open.size > 0 || menuOpen;
  return (
    <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
      <Tip label={label} side="bottom" disabled={menuOpen}>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              data-workbench-toggle=""
              aria-label={label}
              data-attention={attention}
              className={cn("relative shrink-0 rounded-md", active ? ON : OFF)}
            />
          }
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
        </DropdownMenuTrigger>
      </Tip>
      <ViewMenuContent views={views} isOpen={(key) => open.has(key)} attention={attention} onPick={onPick} />
    </DropdownMenu>
  );
}
