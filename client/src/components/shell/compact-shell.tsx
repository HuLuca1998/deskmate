import { Menu, MessageSquare, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { OpenRequest } from "../../../../server/src/contract/open.ts";
import type { PluginInfo } from "../../../../server/src/contract/plugins/info.ts";
import { viewKey } from "../../../../server/src/contract/workbench.ts";
import { useT } from "../../i18n/use-t.ts";
import { DUR, exit } from "../../lib/motion.ts";
import { isDesktop, useVisualViewportLayout } from "../../lib/platform.ts";
import { reducedMotion } from "../../lib/reduced-motion.ts";
import { ChatPanel } from "../../panels/chat/chat-panel.tsx";
import {
  chatPanelId,
  isChatPanelId,
  isMonitorPanelId,
  monitorSessionId,
  sessionIdFromPanel,
} from "../../panels/chat/chat-panels.ts";
import { TaskMonitorPanel } from "../../panels/chat/task-monitor.tsx";
import { showWhenReady, workbenchOf } from "../../panels/chat/workbench/bus.ts";
import { viewOpener, viewOpenKey } from "../../panels/chat/workbench/views.ts";
import { HomePanel } from "../../panels/home/home-panel.tsx";
import { RolesPanel } from "../../panels/roles/roles-panel.tsx";
import { SessionsPanel } from "../../panels/sessions/sessions-panel.tsx";
import { sendOpen } from "../../plugins/open-bus.ts";
import { PluginPanelBody } from "../../plugins/plugin-panel.tsx";
import { isPluginPanelId, openerPanel } from "../../plugins/plugin-panels.ts";
import { ErrorBoundary } from "../errors/error-boundary.tsx";
import { PanelFallback } from "../errors/fallbacks.tsx";
import { Tip } from "../tooltip.tsx";
import type { DockControls } from "./dock.tsx";
import { partitionPluginPanels, togglePinnedPlugin } from "./menu-plugins.ts";
import type { OpenResult } from "./open-service.ts";
import { OwnerMenu } from "./owner-menu.tsx";
import {
  CONTENT_PANELS,
  getChatPanels,
  getPluginPanels,
  panelMeta,
  panelTitleKey,
  SESSIONS_PANEL,
  subscribeChatPanels,
  subscribePluginPanels,
} from "./panels.ts";
import { PluginMenuGroup } from "./plugin-menu-group.tsx";
import { ProjectMenuGroup } from "./project-menu.tsx";
import { useShell } from "./shell-context.ts";
import { PluginErrorTag, SIDEBAR_ROW, SidebarStatusDot } from "./sidebar-parts.tsx";

/**
 * 手机 / 窄屏外层外壳（docs/adr-024 §3，任务 G 第 17、19 条）：
 * - 关掉 dockview 拖动分栏，一次只露一个面板；
 * - 顶部一行「44×44 菜单按钮 + 当前标题」，适配刘海安全区（--safe-top）；
 * - 菜单做成从左边滑出的抽屉（纯 transform + opacity），复用插件与项目清单并放大所有触摸点按区至 >= 44×44；
 * - 监听 visualViewport，虚拟键盘弹起时收紧高度，保证输入框始终可见。
 */

interface CompactShellProps {
  controls: { current: DockControls | undefined };
}

function useActiveDisplay(panelId: string) {
  const { t } = useT();
  useSyncExternalStore(subscribePluginPanels, getPluginPanels);
  useSyncExternalStore(subscribeChatPanels, getChatPanels);
  const isChat = isChatPanelId(panelId);
  const meta = panelMeta(panelId);
  const title = isChat ? meta?.chat?.title.trim() || t("chat:untitled") : t(panelTitleKey(panelId));
  const Icon = meta?.icon ?? (isChat ? MessageSquare : undefined);
  return { title, Icon };
}

export function CompactShell({ controls }: CompactShellProps) {
  const { t } = useT();
  const shell = useShell();
  const [activeId, setActiveId] = useState("home");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerMounted, setDrawerMounted] = useState(false);
  const [drawerVisible, setDrawerVisible] = useState(false);
  const viewport = useVisualViewportLayout(true);

  const plugins = useSyncExternalStore(subscribePluginPanels, getPluginPanels);
  const chats = useSyncExternalStore(subscribeChatPanels, getChatPanels);
  const { pinned, grouped, pinnedSet } = partitionPluginPanels(plugins.list, shell.settings.menu.pinnedPlugins);
  const { title, Icon } = useActiveDisplay(activeId);

  const openPanel = useCallback((id: string) => {
    setActiveId(id);
    setDrawerOpen(false);
  }, []);

  // 面板对应的插件或对话被删/关闭时回退到首页
  useEffect(() => {
    if (isPluginPanelId(activeId) && plugins.loaded && !panelMeta(activeId)) setActiveId("home");
    if (isChatPanelId(activeId) && chats.loaded && !panelMeta(activeId)) setActiveId("home");
  }, [activeId, plugins, chats]);

  // 抽屉进出场（纯 transform + opacity，减少动态效果时去掉滑移、保留柔和淡入淡出，08-motion §1、§6）
  useEffect(() => {
    if (drawerOpen) {
      setDrawerMounted(true);
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setDrawerVisible(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    setDrawerVisible(false);
    const delay = exit(reducedMotion() ? DUR[1] : DUR[3]) + 20;
    const timer = setTimeout(() => setDrawerMounted(false), delay);
    return () => clearTimeout(timer);
  }, [drawerOpen]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  const openTarget = useCallback(
    (request: OpenRequest, list: readonly PluginInfo[]): OpenResult | undefined => {
      if (!getPluginPanels().loaded) return undefined;
      const opener = request.session ? viewOpener(list, request.target) : undefined;
      const delivery = { target: request.target, source: request.source };
      if (opener && request.session) {
        const key = viewKey(opener.plugin, opener.view);
        const page = viewOpenKey(request.session, key);
        if (request.source === "follow") {
          return workbenchOf(request.session)?.showing(key) && sendOpen(page, delivery) ? "followed" : "skipped";
        }
        setActiveId(chatPanelId(request.session));
        setDrawerOpen(false);
        if (showWhenReady(request.session, key)) sendOpen(page, delivery);
        return "opened";
      }
      const panelId = openerPanel(list, request.target);
      if (!panelId) return "noHandler";
      if (request.source === "follow") return sendOpen(panelId, delivery) ? "followed" : "skipped";
      openPanel(panelId);
      sendOpen(panelId, delivery);
      return "opened";
    },
    [openPanel],
  );

  useEffect(() => {
    controls.current = {
      reset: () => {
        // 手机上只有一栏：回首页就是默认，没有可撤销的分栏
        openPanel("home");
        return undefined;
      },
      open: openPanel,
      openTarget,
      closeActive: () => {
        if (drawerOpen) {
          setDrawerOpen(false);
          return true;
        }
        if (activeId !== "home") {
          setActiveId("home");
          return true;
        }
        return false;
      },
    };
  }, [controls, openPanel, openTarget, drawerOpen, activeId]);

  const openSet = useMemo(() => new Set([activeId]), [activeId]);
  const togglePin = (panelId: string) =>
    shell.patch({ menu: { pinnedPlugins: togglePinnedPlugin(shell.settings.menu.pinnedPlugins, panelId) } });

  const renderPanel = () => {
    if (activeId === "home") {
      return (
        <HomePanel registry={shell.registry} layout={shell.homeLayout} edit={isDesktop ? shell.homeEdit : undefined} />
      );
    }
    if (activeId === "roles") {
      return <RolesPanel />;
    }
    if (activeId === SESSIONS_PANEL) {
      return <SessionsPanel onOpenPanel={openPanel} />;
    }
    if (isMonitorPanelId(activeId)) {
      const sessionId = monitorSessionId(activeId);
      return sessionId ? <TaskMonitorPanel sessionId={sessionId} /> : null;
    }
    if (isChatPanelId(activeId)) {
      const sessionId = sessionIdFromPanel(activeId);
      return sessionId ? <ChatPanel sessionId={sessionId} onGone={() => setActiveId("home")} /> : null;
    }
    return <PluginPanelBody id={activeId} />;
  };

  return (
    <div
      data-compact-shell=""
      style={
        viewport
          ? {
              height: viewport.height,
              transform: viewport.offsetTop > 0 ? `translateY(${viewport.offsetTop}px)` : undefined,
            }
          : undefined
      }
      className="relative flex h-full w-full flex-col overflow-hidden bg-background text-foreground"
    >
      <header
        data-compact-topbar=""
        inert={drawerOpen}
        className="flex shrink-0 items-center gap-2 border-b border-border-strong bg-background pt-[var(--safe-top)] pr-[max(0.375rem,var(--safe-right))] pl-[max(0.375rem,var(--safe-left))]"
      >
        <Tip label={t("shell:openMenu")} side="bottom" disabled={drawerOpen}>
          <Button
            variant="ghost"
            size="icon"
            data-compact-menu-trigger=""
            aria-label={t("shell:openMenu")}
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen(true)}
            className="size-11 shrink-0 rounded-lg text-muted-foreground"
          >
            <Menu className="size-5" />
          </Button>
        </Tip>
        <div className="flex min-w-0 flex-1 items-center gap-2 pr-2">
          {Icon ? <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden /> : null}
          <h1 data-compact-title="" className="m-0 min-w-0 flex-1 truncate text-body font-semibold text-foreground">
            {title}
          </h1>
        </div>
      </header>

      <main
        inert={drawerOpen}
        className="relative min-h-0 flex-1 overflow-hidden pr-[var(--safe-right)] pl-[var(--safe-left)]"
      >
        <ErrorBoundary key={activeId} scope={`panel:${activeId}`} fallback={PanelFallback}>
          {renderPanel()}
        </ErrorBoundary>
      </main>

      {drawerMounted ? (
        <div
          data-compact-drawer=""
          data-open={drawerVisible ? "true" : "false"}
          className={cn("fixed inset-0 z-40 overflow-hidden", !drawerOpen && "pointer-events-none")}
        >
          <button
            type="button"
            tabIndex={-1}
            data-compact-scrim=""
            aria-label={t("shell:closeMenu")}
            onClick={() => setDrawerOpen(false)}
            className={cn(
              "absolute inset-0 bg-[var(--scrim-drawer)] transition-opacity",
              drawerVisible
                ? "opacity-100 duration-(--dur-2) ease-(--ease-out-soft)"
                : "opacity-0 [transition-duration:calc(var(--dur-2)*0.6)] ease-in",
            )}
          />
          <aside
            aria-label={t("shell:panel.menu")}
            className={cn(
              "absolute inset-y-0 left-0 flex w-[min(300px,84vw)] flex-col border-r border-border-strong bg-sidebar pt-[var(--safe-top)] pr-2 pb-[max(0.75rem,var(--safe-bottom))] pl-[max(0.5rem,var(--safe-left))] text-sidebar-foreground shadow-dialog will-change-transform transition-[opacity,transform,translate,scale]",
              drawerVisible
                ? "translate-x-0 opacity-100 duration-(--dur-3) ease-(--ease-out-soft)"
                : "-translate-x-full opacity-0 [transition-duration:calc(var(--dur-3)*0.6)] ease-in motion-reduce:translate-x-0",
            )}
          >
            <div className="flex h-12 shrink-0 items-center justify-between px-1.5">
              <span className="pl-1 text-body font-semibold tracking-tight text-sidebar-foreground">Deskmate</span>
              <Tip label={t("shell:closeMenu")} side="bottom">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t("shell:closeMenu")}
                  onClick={() => setDrawerOpen(false)}
                  className="size-11 rounded-lg text-muted-foreground"
                >
                  <X className="size-5" />
                </Button>
              </Tip>
            </div>
            <nav
              className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain px-0.5"
              aria-label={t("shell:panels")}
            >
              {[...CONTENT_PANELS, ...pinned].map((p) => {
                const active = activeId === p.id;
                const itemTitle = t(panelTitleKey(p.id));
                const ItemIcon = p.icon;
                const pluginError = p.plugin?.error;
                const hasError = Boolean(pluginError);
                const retrying = pluginError?.retryAt !== undefined;
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => openPanel(p.id)}
                    className={cn(
                      SIDEBAR_ROW,
                      "min-h-11 w-full",
                      (active || hasError) && "text-sidebar-foreground",
                      active && "bg-sidebar-accent",
                    )}
                  >
                    <ItemIcon
                      className={cn("size-4 shrink-0", hasError && (retrying ? "text-warn" : "text-destructive"))}
                    />
                    <span className="flex-1 truncate text-left">{itemTitle}</span>
                    {hasError ? (
                      <PluginErrorTag retrying={retrying} />
                    ) : (
                      <SidebarStatusDot open={active} error={false} retrying={false} compact={false} />
                    )}
                  </button>
                );
              })}
              <PluginMenuGroup
                onOpenPanel={openPanel}
                compact={false}
                touch
                allPlugins={plugins.list}
                groupedPlugins={grouped}
                pinnedSet={pinnedSet}
                openPanels={openSet}
                activePanel={activeId}
                onTogglePin={togglePin}
              />
              <ProjectMenuGroup
                onOpenPanel={openPanel}
                compact={false}
                touch
                openPanels={openSet}
                activePanel={activeId}
              />
            </nav>
            <div className="w-full pt-2">
              <OwnerMenu compact={false} touch />
            </div>
          </aside>
        </div>
      ) : null}
    </div>
  );
}
