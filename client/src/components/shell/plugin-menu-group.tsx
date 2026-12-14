import { ChevronRight, Pin, PinOff, Plug, Settings2, Store } from "lucide-react";
import { useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { useT } from "../../i18n/use-t.ts";
import { Tip } from "../tooltip.tsx";
import type { PanelMeta } from "./panels.ts";
import { useShell } from "./shell-context.ts";
import { endSidebarDrag, startSidebarDrag } from "./sidebar-drag.ts";
import { PluginErrorTag, SIDEBAR_ROW, SidebarStatusDot } from "./sidebar-parts.tsx";

interface PluginMenuGroupProps {
  onOpenPanel(id: string): void;
  compact: boolean;
  /** 允许从插件菜单项拖到右边 dockview 分栏（手机壳不开启） */
  draggable?: boolean;
  /** 触摸/手机抽屉模式：放大点击区至 >= 44px，不依赖悬停 */
  touch?: boolean;
  /** 所有已启用插件的菜单项（浮层里全部展示，方便一键固定/取消固定） */
  allPlugins: readonly PanelMeta[];
  /** 未固定在外层、收在聚合里的插件面板 */
  groupedPlugins: readonly PanelMeta[];
  pinnedSet: ReadonlySet<string>;
  openPanels: ReadonlySet<string>;
  activePanel: string | undefined;
  onTogglePin(panelId: string): void;
}

/**
 * 侧边栏「插件」聚合入口 + 右侧弹出菜单（product.md 第 82 条）：
 * 复用 DropdownMenu（自带焦点管理、方向键与 Esc 关闭），支持悬停或点击在侧边栏右侧弹出插件列表，
 * 每项可点击打开面板或点图钉固定/取消固定到侧边栏外层；底部直达插件市场与管理插件。
 */
export function PluginMenuGroup(props: PluginMenuGroupProps) {
  const { t } = useT();
  const { openSettings } = useShell();
  const [open, setOpen] = useState(false);

  const groupedActive = props.groupedPlugins.some((p) => props.activePanel === p.id);
  const groupedOpen = props.groupedPlugins.some((p) => props.openPanels.has(p.id));
  const groupedError = props.groupedPlugins.some((p) => Boolean(p.plugin?.error));
  const groupedStopped = props.groupedPlugins.some(
    (p) => Boolean(p.plugin?.error) && p.plugin?.error?.retryAt === undefined,
  );
  const label = t("shell:pluginsMenu.label");

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <Tip label={props.compact ? label : undefined} side="right" disabled={open}>
        <DropdownMenuTrigger
          openOnHover={!props.touch}
          delay={60}
          closeDelay={140}
          aria-label={label}
          aria-current={groupedActive ? "page" : undefined}
          className={cn(
            SIDEBAR_ROW,
            props.touch && "min-h-11",
            groupedOpen && "text-sidebar-foreground",
            (groupedActive || open) && "bg-sidebar-accent text-sidebar-foreground",
            props.compact && "w-11 justify-center px-0",
          )}
        >
          <Plug className="size-4 shrink-0" />
          {props.compact ? null : (
            <>
              <span className="flex-1 truncate text-left">{label}</span>
              <ChevronRight className="size-3.5 shrink-0 opacity-60" />
            </>
          )}
          <SidebarStatusDot
            open={groupedOpen}
            error={groupedError}
            retrying={!groupedStopped}
            compact={props.compact}
          />
        </DropdownMenuTrigger>
      </Tip>

      <DropdownMenuContent side="right" align="start" sideOffset={8} className="w-56 rounded-xl p-1.5 shadow-dialog">
        {props.allPlugins.length === 0 ? (
          <div className="px-2.5 py-2 text-xs text-muted-foreground">{t("shell:pluginsMenu.empty")}</div>
        ) : (
          <div className="flex max-h-64 flex-col gap-0.5 overflow-y-auto">
            {props.allPlugins.map((p) => {
              const isOpen = props.openPanels.has(p.id);
              const isActive = props.activePanel === p.id;
              const isPinned = props.pinnedSet.has(p.id);
              const pluginError = p.plugin?.error;
              const hasError = Boolean(pluginError);
              const retrying = pluginError?.retryAt !== undefined;
              const title = t(`shell:panel.${p.id}`);
              const Icon = p.icon;
              const pinLabel = t(isPinned ? "shell:pluginsMenu.unpin" : "shell:pluginsMenu.pin", { name: title });
              const itemLabel = hasError
                ? t(retrying ? "plugins:error.menuRetrying" : "plugins:error.menuError", { name: title })
                : title;
              return (
                <div
                  key={p.id}
                  className={cn(
                    "group flex items-center gap-1 rounded-lg pr-1",
                    isActive && "bg-accent text-accent-foreground",
                  )}
                >
                  <Tip label={hasError ? itemLabel : undefined} side="right">
                    <DropdownMenuItem
                      draggable={props.draggable}
                      data-sidebar-panel={p.id}
                      aria-label={itemLabel}
                      data-plugin-error={hasError ? (retrying ? "retrying" : "stopped") : undefined}
                      onClick={() => props.onOpenPanel(p.id)}
                      onDragStart={props.draggable ? (e) => startSidebarDrag(e, p.id) : undefined}
                      onDragEnd={
                        props.draggable
                          ? () => {
                              endSidebarDrag();
                              setOpen(false);
                            }
                          : undefined
                      }
                      className={cn(
                        "min-w-0 flex-1 gap-2 rounded-lg px-2 text-body font-medium",
                        props.touch ? "min-h-11" : "h-8",
                      )}
                    >
                      <Icon
                        className={cn(
                          "size-4 shrink-0",
                          hasError
                            ? retrying
                              ? "text-warn"
                              : "text-destructive"
                            : "text-muted-foreground group-hover:text-foreground",
                        )}
                      />
                      <span className="flex-1 truncate text-left">{title}</span>
                      {hasError ? (
                        <PluginErrorTag retrying={retrying} />
                      ) : isOpen ? (
                        <i aria-hidden className="size-[5px] shrink-0 rounded-full bg-primary" />
                      ) : null}
                    </DropdownMenuItem>
                  </Tip>
                  <Tip label={pinLabel} side="right">
                    <button
                      type="button"
                      aria-label={pinLabel}
                      aria-pressed={isPinned}
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onTogglePin(p.id);
                      }}
                      className={cn(
                        "dm-press-icon dm-touch-target flex shrink-0 items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        props.touch ? "size-11 rounded-md" : "size-6 rounded-sm",
                        isPinned
                          ? "bg-primary-soft text-primary-text opacity-100 ring-1 ring-inset ring-primary-border hover:bg-primary-hover"
                          : "dm-hover-reveal text-muted-foreground opacity-40 group-hover:opacity-100 hover:bg-secondary hover:text-foreground focus-visible:opacity-100",
                      )}
                    >
                      {isPinned ? (
                        <PinOff className={props.touch ? "size-4" : "size-3.5"} />
                      ) : (
                        <Pin className={props.touch ? "size-4" : "size-3.5"} />
                      )}
                    </button>
                  </Tip>
                </div>
              );
            })}
          </div>
        )}

        <DropdownMenuSeparator className="my-1.5" />
        <DropdownMenuItem
          onClick={() => openSettings("market")}
          className="h-8 gap-2 rounded-lg px-2 text-xs font-medium text-muted-foreground"
        >
          <Store className="size-3.5 shrink-0" />
          <span className="truncate">{t("shell:pluginsMenu.market")}</span>
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => openSettings("plugins")}
          className="h-8 gap-2 rounded-lg px-2 text-xs font-medium text-muted-foreground"
        >
          <Settings2 className="size-3.5 shrink-0" />
          <span className="truncate">{t("shell:pluginsMenu.manage")}</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
