import type { DockviewApi, IDockviewPanelProps } from "dockview-react";
import { PinOff } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";
import { useT } from "../../i18n/use-t.ts";
import { isChatPanelId } from "../../panels/chat/chat-panels.ts";
import { markGroups } from "./mark-groups.ts";
import { partitionPluginPanels, togglePinnedPlugin } from "./menu-plugins.ts";
import { OwnerMenu } from "./owner-menu.tsx";
import {
  CONTENT_PANELS,
  getPluginPanels,
  MENU_PANEL,
  panelMeta,
  panelTitleKey,
  subscribePluginPanels,
} from "./panels.ts";
import { PluginMenuGroup } from "./plugin-menu-group.tsx";
import { ProjectMenuGroup } from "./project-menu.tsx";
import { useShell } from "./shell-context.ts";

/** 打开一个面板；已经开着就切过去。放进现有的内容分组里，一个都不剩时放在菜单右边 */
export function openPanel(api: DockviewApi, id: string): void {
  const existing = api.getPanel(id);
  if (existing) {
    existing.api.setActive();
    return;
  }
  const isChat = isChatPanelId(id);
  const meta = panelMeta(id);
  if (!meta && !isChat) return;
  const anchor = api.panels.find((panel) => panel.id !== MENU_PANEL);
  api.addPanel({
    id,
    // 插件的菜单项都是同一种面板（plugins/plugin-panel.tsx），对话面板共用 panels/chat/chat-panel.tsx
    component: isChat ? "chat" : meta?.plugin ? "plugin" : id,
    title: id,
    position: anchor
      ? { referencePanel: anchor.id, direction: "within" }
      : { referencePanel: MENU_PANEL, direction: "right" },
  });
}

interface MenuState {
  open: ReadonlySet<string>;
  active: string | undefined;
}

/**
 * 当前项：亮着的那个面板。菜单自己也是一个面板——点了左下角的主人菜单、关掉设置后，亮着的会变成菜单本身，
 * 这时沿用上一个内容面板，不然菜单里一项都不亮（审查实测：两项的 aria-current 都是 null）
 */
function readState(api: DockviewApi, previous?: string): MenuState {
  const id = api.activePanel?.id;
  return {
    open: new Set(api.panels.map((p) => p.id)),
    active: id === MENU_PANEL ? previous : id,
  };
}

/**
 * 菜单：一条侧栏，从顶部栏下面开始（product.md 第 46、56 条）。面板列表在上，左下角是主人菜单
 * （设置、外观、语言都从那里进，用户 2026-12-01 给的参考图）。
 * 切换菜单的按钮不在这里，固定在顶部栏最左边（top-bar.tsx），菜单换档时它不挪。
 * 只有图标那一档只露图标；隐藏那一档整组藏起来（menu-motion.ts）。
 */
export function MenuPanel({ containerApi }: IDockviewPanelProps) {
  const { t } = useT();
  const shell = useShell();
  const [state, setState] = useState(() => readState(containerApi));
  const ref = useRef<HTMLDivElement>(null);
  const compact = shell.settings.menu.mode !== "full";
  // 插件菜单项默认聚合在「插件」入口里；用户固定到外层的直接排在核心面板后面（product.md 第 82 条）
  const plugins = useSyncExternalStore(subscribePluginPanels, getPluginPanels);
  const { pinned, grouped, pinnedSet } = partitionPluginPanels(plugins.list, shell.settings.menu.pinnedPlugins);
  const togglePin = (panelId: string) =>
    shell.patch({ menu: { pinnedPlugins: togglePinnedPlugin(shell.settings.menu.pinnedPlugins, panelId) } });

  // 菜单的内容是 dockview 建好分组之后才画进去的：画好了再做一次记号，不然第一眼菜单那组还带着标签栏
  useLayoutEffect(() => {
    const host = ref.current?.closest<HTMLElement>("[data-dock]");
    if (host) markGroups(host);
  }, []);

  useEffect(() => {
    const refresh = () => setState((now) => readState(containerApi, now.active));
    // 只在面板开关、切换时刷新；版面尺寸变化（拖分隔缝、菜单换档的每一帧）不用重画菜单
    const subs = [
      containerApi.onDidAddPanel(refresh),
      containerApi.onDidRemovePanel(refresh),
      containerApi.onDidActivePanelChange(refresh),
    ];
    return () => {
      for (const sub of subs) sub.dispose();
    };
  }, [containerApi]);

  return (
    <div
      ref={ref}
      data-menu-pane=""
      // 从顶部栏下面开始：上面留出顶部栏的高度（44），透出后面那一整条顶部栏
      className={cn(
        "mt-11 flex h-[calc(100%-2.75rem)] flex-col bg-sidebar px-2 pt-2 pb-2.5 text-sidebar-foreground transition-opacity duration-(--dur-2)",
        shell.settings.menu.mode === "hidden" && "opacity-0",
        compact && "items-center",
      )}
    >
      <nav className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto" aria-label={t("shell:panels")}>
        {[...CONTENT_PANELS, ...pinned].map((p) => {
          const open = state.open.has(p.id);
          const active = state.active === p.id;
          const title = t(panelTitleKey(p.id));
          const Icon = p.icon;
          const isPinnedPlugin = Boolean(p.plugin);
          const pluginError = p.plugin?.error;
          const hasError = Boolean(pluginError);
          const retrying = pluginError?.retryAt !== undefined;
          const buttonLabel = hasError
            ? t(retrying ? "plugins:error.menuRetrying" : "plugins:error.menuError", { name: title })
            : title;
          const unpinLabel = t("shell:pluginsMenu.unpin", { name: title });
          return (
            <div key={p.id} className={cn("group relative flex shrink-0 items-center", compact && "justify-center")}>
              <button
                type="button"
                title={buttonLabel}
                aria-label={buttonLabel}
                aria-current={active ? "page" : undefined}
                data-plugin-error={hasError ? (retrying ? "retrying" : "stopped") : undefined}
                onClick={() => openPanel(containerApi, p.id)}
                className={cn(
                  "relative flex h-[34px] w-full shrink-0 items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium text-muted-foreground transition-[background-color,color,transform,translate,scale] duration-(--dur-1) outline-none hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sidebar-ring active:scale-[0.97]",
                  (open || hasError) && "text-sidebar-foreground",
                  active && "bg-sidebar-accent text-sidebar-foreground",
                  compact && "w-11 justify-center px-0",
                  !compact && isPinnedPlugin && "group-hover:pr-8 group-focus-within:pr-8",
                )}
              >
                <Icon className={cn("size-4 shrink-0", hasError && (retrying ? "text-warn" : "text-destructive"))} />
                {compact ? null : <span className="flex-1 truncate text-left">{title}</span>}
                {hasError && !compact ? (
                  <span
                    className={cn(
                      "inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] leading-none font-medium text-foreground ring-1 ring-inset",
                      retrying ? "bg-warn/14 ring-warn/35" : "bg-destructive/12 ring-destructive/30",
                    )}
                  >
                    <i aria-hidden className={cn("size-1.5 rounded-full", retrying ? "bg-warn" : "bg-destructive")} />
                    {t(retrying ? "plugins:error.retryingTag" : "plugins:error.tag")}
                  </span>
                ) : (
                  /* 开着的面板后面一个小点；纯图标档出错时放大为醒目状态点 */
                  <i
                    className={cn(
                      "size-[5px] shrink-0 rounded-full bg-sidebar-primary opacity-0 transition-opacity duration-(--dur-1)",
                      open && "opacity-100",
                      compact && "absolute top-[7px] right-[7px] size-1",
                      compact &&
                        hasError &&
                        cn(
                          "top-[6px] right-[6px] size-2 opacity-100 ring-2 ring-sidebar",
                          retrying ? "bg-warn" : "bg-destructive",
                        ),
                    )}
                  />
                )}
              </button>
              {!compact && isPinnedPlugin ? (
                <button
                  type="button"
                  title={unpinLabel}
                  aria-label={unpinLabel}
                  onClick={() => togglePin(p.id)}
                  className="absolute right-1 flex size-6 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-[opacity,color,background-color] duration-(--dur-1) outline-none group-hover:opacity-100 hover:bg-secondary hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sidebar-ring"
                >
                  <PinOff className="size-3" />
                </button>
              ) : null}
            </div>
          );
        })}
        <PluginMenuGroup
          containerApi={containerApi}
          compact={compact}
          allPlugins={plugins.list}
          groupedPlugins={grouped}
          pinnedSet={pinnedSet}
          openPanels={state.open}
          activePanel={state.active}
          onTogglePin={togglePin}
        />
        {/* 插件在项目上面（用户 2026-12-04 定） */}
        <ProjectMenuGroup
          containerApi={containerApi}
          compact={compact}
          openPanels={state.open}
          activePanel={state.active}
        />
      </nav>
      <div className={cn("w-full pt-2", compact && "flex justify-center")}>
        <OwnerMenu compact={compact} />
      </div>
    </div>
  );
}
