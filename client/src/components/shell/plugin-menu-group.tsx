import type { DockviewApi } from "dockview-react";
import { ChevronRight, Pin, PinOff, Plug, Settings2, Store } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { useT } from "../../i18n/use-t.ts";
import { openPanel } from "./menu-panel.tsx";
import type { PanelMeta } from "./panels.ts";
import { useShell } from "./shell-context.ts";

interface PluginMenuGroupProps {
  containerApi: DockviewApi;
  compact: boolean;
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
 * 侧边栏「插件」聚合入口 + 右侧悬浮弹出菜单（product.md 第 82 条）：
 * 悬停或点击在侧边栏右侧平滑浮出插件菜单列表（完整档与纯图标档都可用），
 * 每项可点击打开面板或点图钉固定/取消固定到侧边栏外层；底部直达插件市场与管理插件。
 */
export function PluginMenuGroup(props: PluginMenuGroupProps) {
  const { t } = useT();
  const { openSettings } = useShell();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hoverOpenedAt = useRef(0);

  const groupedActive = props.groupedPlugins.some((p) => props.activePanel === p.id);
  const groupedOpen = props.groupedPlugins.some((p) => props.openPanels.has(p.id));
  const groupedError = props.groupedPlugins.some((p) => Boolean(p.plugin?.error));
  const groupedStopped = props.groupedPlugins.some(
    (p) => Boolean(p.plugin?.error) && p.plugin?.error?.retryAt === undefined,
  );
  const label = t("shell:pluginsMenu.label");

  const syncPosition = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const estHeight = Math.min(360, 110 + props.allPlugins.length * 36);
    const maxTop = Math.max(12, window.innerHeight - estHeight - 12);
    setPos({
      top: Math.min(rect.top, maxTop),
      left: rect.right + 8,
    });
  }, [props.allPlugins.length]);

  const show = useCallback(
    (byHover = false) => {
      clearTimeout(closeTimer.current);
      syncPosition();
      if (byHover && !open) hoverOpenedAt.current = Date.now();
      setOpen(true);
    },
    [open, syncPosition],
  );

  const scheduleClose = useCallback(() => {
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setOpen(false), 140);
  }, []);

  useEffect(() => () => clearTimeout(closeTimer.current), []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        title={label}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-current={groupedActive ? "page" : undefined}
        onMouseEnter={() => show(true)}
        onMouseLeave={scheduleClose}
        onClick={() => {
          // 刚移上去触发悬停展开时再顺手点一下，应当保持展开而不是立刻关掉
          if (open && Date.now() - hoverOpenedAt.current > 350) setOpen(false);
          else show(false);
        }}
        className={cn(
          "relative flex h-[34px] shrink-0 items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium text-muted-foreground transition-[background-color,color,transform,translate,scale] duration-(--dur-1) outline-none hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sidebar-ring active:scale-[0.97]",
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
        <i
          className={cn(
            "size-[5px] shrink-0 rounded-full bg-sidebar-primary opacity-0 transition-opacity duration-(--dur-1)",
            (groupedOpen || groupedError) && "opacity-100",
            groupedError && (groupedStopped ? "bg-destructive" : "bg-warn"),
            props.compact && "absolute top-[7px] right-[7px] size-1",
            props.compact && groupedError && "top-[6px] right-[6px] size-2 ring-2 ring-sidebar",
          )}
        />
      </button>

      {open
        ? createPortal(
            <div
              ref={popoverRef}
              role="menu"
              aria-label={label}
              onMouseEnter={() => clearTimeout(closeTimer.current)}
              onMouseLeave={scheduleClose}
              style={{ top: pos.top, left: pos.left }}
              className="fixed z-50 w-56 animate-[dm-pop-in_var(--dur-2)_var(--ease-pop)_backwards] rounded-xl bg-popover p-1.5 text-popover-foreground shadow-dialog ring-1 ring-border"
            >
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
                          "group flex items-center gap-1 rounded-lg pr-1 transition-colors duration-(--dur-1) hover:bg-accent/70",
                          isActive && "bg-accent text-accent-foreground",
                        )}
                      >
                        <button
                          type="button"
                          role="menuitem"
                          title={itemLabel}
                          aria-label={itemLabel}
                          data-plugin-error={hasError ? (retrying ? "retrying" : "stopped") : undefined}
                          onClick={() => {
                            openPanel(props.containerApi, p.id);
                            setOpen(false);
                          }}
                          className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                            <span
                              className={cn(
                                "inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] leading-none font-medium text-foreground ring-1 ring-inset",
                                retrying ? "bg-warn/14 ring-warn/35" : "bg-destructive/12 ring-destructive/30",
                              )}
                            >
                              <i
                                aria-hidden
                                className={cn("size-1.5 rounded-full", retrying ? "bg-warn" : "bg-destructive")}
                              />
                              {t(retrying ? "plugins:error.retryingTag" : "plugins:error.tag")}
                            </span>
                          ) : isOpen ? (
                            <i aria-hidden className="size-[5px] shrink-0 rounded-full bg-primary" />
                          ) : null}
                        </button>
                        <button
                          type="button"
                          title={pinLabel}
                          aria-label={pinLabel}
                          aria-pressed={isPinned}
                          onClick={(e) => {
                            e.stopPropagation();
                            props.onTogglePin(p.id);
                          }}
                          className={cn(
                            "flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-[opacity,color,background-color,transform,translate,scale] duration-(--dur-1) outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.92]",
                            isPinned
                              ? "text-primary opacity-100"
                              : "opacity-40 group-hover:opacity-100 focus-visible:opacity-100",
                          )}
                        >
                          {isPinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="my-1.5 h-px bg-border" />
              <div className="flex flex-col gap-0.5">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    openSettings("market");
                  }}
                  className="flex h-8 w-full items-center gap-2 rounded-lg px-2 text-xs font-medium text-muted-foreground transition-colors duration-(--dur-1) outline-none hover:bg-accent/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Store className="size-3.5 shrink-0" />
                  <span className="truncate">{t("shell:pluginsMenu.market")}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    openSettings("plugins");
                  }}
                  className="flex h-8 w-full items-center gap-2 rounded-lg px-2 text-xs font-medium text-muted-foreground transition-colors duration-(--dur-1) outline-none hover:bg-accent/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Settings2 className="size-3.5 shrink-0" />
                  <span className="truncate">{t("shell:pluginsMenu.manage")}</span>
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
