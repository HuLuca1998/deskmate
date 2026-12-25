import { type DockviewApi, DockviewReact, type DockviewReadyEvent, type IDockviewPanelProps } from "dockview-react";
import { type FunctionComponent, useCallback, useEffect, useRef } from "react";
import { readSavedDock } from "../../../../server/src/contract/checks.ts";
import type { OpenRequest } from "../../../../server/src/contract/open.ts";
import type { PluginInfo } from "../../../../server/src/contract/plugins/info.ts";
import type { Settings } from "../../../../server/src/contract/settings.ts";
import { saveLayout } from "../../api/dock.ts";
import { isDesktop } from "../../lib/platform.ts";
import { ChatPanelContent } from "../../panels/chat/chat-panel.tsx";
import { isChatPanelId, savedChatPanels } from "../../panels/chat/chat-panels.ts";
import { HomePanel } from "../../panels/home/home-panel.tsx";
import { RolesPanel } from "../../panels/roles/roles-panel.tsx";
import { SessionsPanel } from "../../panels/sessions/sessions-panel.tsx";
import { dropOpen } from "../../plugins/open-bus.ts";
import { PluginPanelContent } from "../../plugins/plugin-panel.tsx";
import { isPluginPanelId, savedPluginPanels } from "../../plugins/plugin-panels.ts";
import { ErrorBoundary } from "../errors/error-boundary.tsx";
import { PanelFallback } from "../errors/fallbacks.tsx";
import {
  dropPanel,
  enforceGroupCap,
  forgetPanelView,
  getLastContentPanelId,
  openPanel,
  seedPanelViews,
  trackPanelView,
} from "./dock-actions.ts";
import { FirstProject } from "./first-project.tsx";
import {
  closeContentGroup,
  EmptyTab,
  GroupRightActions,
  GroupTitleHeader,
  snapshotDock,
  snapshotGroup,
} from "./headers.tsx";
import { markGroups, menuNeighbours, shiftLeads } from "./mark-groups.ts";
import { applyMenuConstraints, holdMenuWidth, restoreMenuWidth, switchMenu } from "./menu-motion.ts";
import { MenuPanel } from "./menu-panel.tsx";
import { type OpenResult, routeOpen } from "./open-service.ts";
import { isContentGroup, resolveCloseAction } from "./panel-close.ts";
import type { DropPosition } from "./panel-open.ts";
import {
  getChatPanels,
  getPluginPanels,
  MENU_PANEL,
  PANEL_IDS,
  panelMeta,
  subscribeChatPanels,
  subscribePluginPanels,
} from "./panels.ts";
import { PinGate } from "./pinned-placeholder.tsx";
import { pruneRetiredPanels, pruneUnknownPanels, startupPanel, stripSavedDockExtras } from "./saved-dock.ts";
import { useShell } from "./shell-context.ts";
import { endSidebarDrag, readSidebarDrag } from "./sidebar-drag.ts";
import "dockview-react/dist/styles/dockview.css";
import "./dockview.css";

function HomeContent(_props: IDockviewPanelProps) {
  const shell = useShell();
  return (
    <PinGate id="home">
      {/* 底色画在这一层：「还没有项目」那一条和下面的格子共用一张底，中间不出接缝 */}
      <div className="flex h-full flex-col bg-background [background-image:var(--panel-glow)]">
        <FirstProject />
        <div className="min-h-0 flex-1">
          <HomePanel
            registry={shell.registry}
            layout={shell.homeLayout}
            edit={isDesktop ? shell.homeEdit : undefined}
            plain
          />
        </div>
      </div>
    </PinGate>
  );
}

function RolesContent(_props: IDockviewPanelProps) {
  return <RolesPanel />;
}

function SessionsContent({ containerApi }: IDockviewPanelProps) {
  return <SessionsPanel onOpenPanel={(id) => openPanel(containerApi, id)} />;
}

/** 每个面板各包一层错误边界：一个面板出错只坏它自己，侧栏和别的面板照常（2026-12-04 黑屏） */
function guarded(Content: FunctionComponent<IDockviewPanelProps>): FunctionComponent<IDockviewPanelProps> {
  return function Guarded(props: IDockviewPanelProps) {
    return (
      <ErrorBoundary scope={`panel:${props.api.id}`} fallback={PanelFallback}>
        <Content {...props} />
      </ErrorBoundary>
    );
  };
}

const COMPONENTS = {
  menu: guarded(MenuPanel),
  home: guarded(HomeContent),
  roles: guarded(RolesContent),
  sessions: guarded(SessionsContent),
  plugin: guarded(PluginPanelContent),
  chat: guarded(ChatPanelContent),
};

/** 插件关了、卸了：它的菜单项面板从版面里收掉（插件列表还没到时不收，免得刚启动就把存着的面板关了） */
function pruneGonePlugins(api: DockviewApi): void {
  if (!getPluginPanels().loaded) return;
  for (const panel of [...api.panels]) {
    if (isPluginPanelId(panel.id) && !panelMeta(panel.id)) panel.api.close();
  }
  keepOneContent(api);
}

/** 对话删了：对应的对话面板从版面里收掉（对话清单还没到时不收） */
function pruneGoneChats(api: DockviewApi): void {
  if (!getChatPanels().loaded) return;
  for (const panel of [...api.panels]) {
    if (isChatPanelId(panel.id) && !panelMeta(panel.id)) panel.api.close();
  }
  keepOneContent(api);
}

/** 收掉没了的面板之后一个内容面板都不剩：补一个首页，不让窗口只剩菜单 */
function keepOneContent(api: DockviewApi): void {
  if (api.panels.some((p) => p.id !== MENU_PANEL) || !api.getPanel(MENU_PANEL)) return;
  api.addPanel({
    id: "home",
    component: "home",
    title: "home",
    position: { referencePanel: MENU_PANEL, direction: "right" },
  });
}

/** 刚装好时的版面：菜单在左边通顶，首页占其余 */
export function defaultDock(api: DockviewApi): void {
  api.clear();
  api.addPanel({ id: "home", component: "home", title: "home" });
  api.addPanel({
    id: MENU_PANEL,
    component: MENU_PANEL,
    title: "menu",
    position: { referencePanel: "home", direction: "left" },
    initialWidth: 188,
  });
}

/** 菜单那一组：别的面板不能拖进去 */
function lockMenu(api: DockviewApi): void {
  const group = api.getPanel(MENU_PANEL)?.group;
  if (group) group.locked = "no-drop-target";
}

interface DockShellProps {
  settings: Settings;
  savedDock: unknown;
  patch(patch: unknown): void;
  /** 版面建好、或恢复了默认版面：播一次入场 */
  onFresh(): void;
  /** 外面要动版面的地方（恢复默认版面）从这里拿 */
  controls: { current: DockControls | undefined };
}

export interface DockControls {
  /** 把所有面板摆回刚装好时的样子；回一个「撤销」（摆回恢复前那一刻的版面），没动成时 undefined */
  reset(): (() => void) | undefined;
  /** 打开或切到指定面板 */
  open(id: string): void;
  /** 有多组时关当前激活的那一栏（绝不关菜单组）；只剩最后一组时返回 false */
  closeActive(): boolean;
  /** 「打开」中介：挑处理的插件、把面板摆到对话右边、目标送进页面（adr-022）；版面还没好时 undefined */
  openTarget(request: OpenRequest, plugins: readonly PluginInfo[]): OpenResult | undefined;
}

const VALID_DROP_POSITIONS = new Set<DropPosition>(["left", "right", "top", "bottom", "center"]);

/**
 * 整个客户端窗口就是一个 dockview（product.md 第 35、141 条）。
 * 顶部不再画页签，每组头上只有一行当前面板标题，贴顶那一行兼做窗口标题栏；菜单是左边通顶的一组。
 */
export function DockShell(props: DockShellProps) {
  const { settings, patch, controls } = props;
  const apiRef = useRef<DockviewApi | undefined>(undefined);
  const hostRef = useRef<HTMLDivElement>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** 菜单换档期间到的「打开」请求：留最后一个，换完档补上 */
  const heldOpen = useRef<{ request: OpenRequest; plugins: readonly PluginInfo[] } | undefined>(undefined);

  const persistLayout = useCallback((api: DockviewApi) => {
    void saveLayout(api.toJSON()).catch(() => {});
  }, []);

  const scheduleSave = useCallback(
    (api: DockviewApi) => {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => persistLayout(api), 300);
    },
    [persistLayout],
  );

  const flushOpen = useCallback(() => {
    const held = heldOpen.current;
    heldOpen.current = undefined;
    if (held && apiRef.current) routeOpen(apiRef.current, held.request, held.plugins);
  }, []);

  /** 菜单现在停在哪一档、是不是正在换档 */
  const menuAt = useRef<{
    mode: Settings["menu"]["mode"] | undefined;
    busy: boolean;
  }>({
    mode: undefined,
    busy: false,
  });
  const latest = useRef(settings);
  latest.current = settings;
  const fresh = useRef(props.onFresh);
  fresh.current = props.onFresh;

  const markAfterChange = useCallback(() => {
    if (!menuAt.current.busy && hostRef.current) markGroups(hostRef.current);
  }, []);

  const settle = useCallback(
    (api: DockviewApi) => {
      const menu = latest.current.menu;
      menuAt.current = { mode: undefined, busy: true };
      switchMenu(api, undefined, menu.mode, menu.width, () => {
        menuAt.current = { mode: menu.mode, busy: false };
        flushOpen();
      });
      lockMenu(api);
      requestAnimationFrame(() => {
        if (hostRef.current) markGroups(hostRef.current);
      });
    },
    [flushOpen],
  );

  const onReady = useCallback(
    (event: DockviewReadyEvent) => {
      const api = event.api;
      apiRef.current = api;
      // 老版面里若有已下线的面板（如搬进设置的 mcp），读之前先收掉，不报错、不留空组；
      // 存下来的插件与对话面板先放行（这时清单还没到），到了再收掉已经没有的
      // 这台不认识的面板（换回旧版本留下的、改了名的）也只收掉它自己，不让整份版面作废
      const builtin: readonly string[] = PANEL_IDS;
      const cleanedDock = pruneUnknownPanels(
        pruneRetiredPanels(props.savedDock),
        (id) => builtin.includes(id) || isPluginPanelId(id) || isChatPanelId(id),
      );
      const saved = readSavedDock(cleanedDock, [
        ...PANEL_IDS,
        ...savedPluginPanels(cleanedDock),
        ...savedChatPanels(cleanedDock),
      ]);
      let restored = false;
      if (saved) {
        try {
          api.fromJSON(stripSavedDockExtras(saved) as unknown as Parameters<DockviewApi["fromJSON"]>[0]);
          restored = api.getPanel(MENU_PANEL) !== undefined;
        } catch {
          // 存下来的版面 dockview 读不了：退回默认版面
          restored = false;
        }
      }
      if (!restored) defaultDock(api);
      // 重启后和上次关闭时一样（product.md 第 127 条）：关掉的首页不补回来，上次停在哪还停在哪
      const startup = startupPanel(
        restored,
        api.panels.map((p) => p.id),
        api.activePanel?.id,
        api.groups.flatMap((g) => (g.activePanel ? [g.activePanel.id] : [])),
      );
      if (startup.addHome) {
        api.addPanel({
          id: "home",
          component: "home",
          title: "home",
          position: { referencePanel: MENU_PANEL, direction: "right" },
        });
      }
      api.getPanel(startup.active)?.api.setActive();
      seedPanelViews(api);
      settle(api);
      pruneGonePlugins(api);
      pruneGoneChats(api);
      if (cleanedDock !== props.savedDock) persistLayout(api);
      subscribePluginPanels(() => pruneGonePlugins(api));
      subscribeChatPanels(() => pruneGoneChats(api));

      api.onDidRemovePanel((panel) => {
        dropOpen(panel.id);
        forgetPanelView(api, panel.id);
      });
      api.onDidActivePanelChange((changed) => {
        const id = changed?.panel?.id;
        if (id) trackPanelView(api, id);
      });
      api.onDidMovePanel((ev) => {
        if (isContentGroup(snapshotGroup(ev.to))) {
          enforceGroupCap(api, ev.to, ev.panel.id);
        }
        markAfterChange();
      });

      // 从侧栏拖入右边版面：允许落到任意内容组的中间（替换）或四条边（分栏），绝不落到菜单组或整窗最外沿
      api.onUnhandledDragOver((dragEvent) => {
        if (dragEvent.target === "edge") return;
        if (!dragEvent.group || !isContentGroup(snapshotGroup(dragEvent.group))) return;
        if (readSidebarDrag(dragEvent.nativeEvent)) {
          dragEvent.accept();
        }
      });
      api.onDidDrop((dropEvent) => {
        const panelId = readSidebarDrag(dropEvent.nativeEvent);
        endSidebarDrag();
        if (!panelId || !dropEvent.group || !isContentGroup(snapshotGroup(dropEvent.group))) return;
        const pos = dropEvent.position as DropPosition;
        if (!VALID_DROP_POSITIONS.has(pos)) return;
        dropPanel(api, panelId, dropEvent.group, pos);
        markAfterChange();
      });

      // 分出或关掉一组后：菜单放回原来的宽度，再同步重算贴顶、data-lead 与 --lead-pad，
      // 避免 dockview 按比例把新旧分栏的宽度摊到菜单头上
      const syncMenuAndGroups = () => {
        const at = menuAt.current;
        if (at.busy) return;
        if (at.mode) restoreMenuWidth(api, at.mode, latest.current.menu.width);
        if (hostRef.current) markGroups(hostRef.current);
      };
      api.onDidAddGroup(syncMenuAndGroups);
      api.onDidRemoveGroup(syncMenuAndGroups);

      api.onDidLayoutChange(() => {
        // 菜单换档的每一帧都会改版面：播完再统一打记号（switchMenu 的 done 里），不每帧都量一遍
        if (!menuAt.current.busy) {
          requestAnimationFrame(() => {
            if (hostRef.current) markGroups(hostRef.current);
          });
        }
        scheduleSave(api);
      });
      // 主人拖着分隔缝改了菜单的宽度：松手时记下来，下次回到这一档还是这么宽。
      // 只认手拖的：窗口变窄时菜单被上限（20%）压窄，那不是主人想要的宽度，不记
      let sashDrag = false;
      const host = hostRef.current;
      host?.addEventListener("pointerdown", (event) => {
        sashDrag = event.target instanceof Element && event.target.closest(".dv-sash") !== null;
      });
      window.addEventListener("pointerup", () => {
        if (!sashDrag) return;
        sashDrag = false;
        const panel = api.getPanel(MENU_PANEL);
        const at = menuAt.current;
        if (!panel || at.busy || at.mode !== "full") return;
        const width = Math.round(panel.api.width);
        if (width !== latest.current.menu.width) patch({ menu: { width } });
      });
    },
    [markAfterChange, patch, persistLayout, props.savedDock, scheduleSave, settle],
  );

  // 设置里的档位变了（左上角按钮、设置对话框、别的窗口）：播一次换档。
  // 播的时候又点了：等这一次播完，再接着换到最新的那一档，不丢、也不卡在半路
  const mode = settings.menu.mode;
  const follow = useCallback(() => {
    const api = apiRef.current;
    const at = menuAt.current;
    const want = latest.current.menu.mode;
    if (!api || at.busy || at.mode === undefined || at.mode === want) return;
    at.busy = true;
    const mark = () => {
      if (hostRef.current) markGroups(hostRef.current);
    };
    // 紧挨着菜单的分组在开始前量一次，之后每一帧只写不读
    const neighbours = hostRef.current ? menuNeighbours(hostRef.current) : [];
    switchMenu(
      api,
      at.mode,
      want,
      latest.current.menu.width,
      () => {
        menuAt.current = { mode: want, busy: false };
        flushOpen();
        mark();
        followRef.current();
      },
      (width) => shiftLeads(neighbours, width),
    );
  }, [flushOpen]);
  const followRef = useRef(follow);
  followRef.current = follow;
  useEffect(() => {
    if (mode) follow();
  }, [mode, follow]);

  // 窗口变大小时菜单保持原来的宽度；停下来 250ms 后放开，按新的窗口宽度重算上限（20%）
  useEffect(() => {
    let release: ReturnType<typeof setTimeout> | undefined;
    const onResize = () => {
      const api = apiRef.current;
      const at = menuAt.current;
      if (hostRef.current) markGroups(hostRef.current);
      if (!api || at.busy || !at.mode) return;
      holdMenuWidth(api, at.mode, latest.current.menu.width);
      clearTimeout(release);
      release = setTimeout(() => {
        const now = menuAt.current;
        if (!now.busy && now.mode) applyMenuConstraints(api, now.mode);
      }, 250);
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      clearTimeout(release);
    };
  }, []);

  useEffect(() => {
    controls.current = {
      reset: () => {
        const api = apiRef.current;
        if (!api || menuAt.current.busy) return undefined;
        const before = api.toJSON();
        defaultDock(api);
        seedPanelViews(api);
        settle(api);
        fresh.current();
        return () => {
          const now = apiRef.current;
          if (!now || menuAt.current.busy) return;
          try {
            now.fromJSON(before);
            settle(now);
            fresh.current();
          } catch {
            // 撤销失败就留在默认版面，不弄坏现在的
          }
        };
      },
      open: (id) => {
        const api = apiRef.current;
        if (api) openPanel(api, id);
      },
      openTarget: (request, plugins) => {
        const api = apiRef.current;
        // 插件面板表还没到：不是「没有插件能处理」，先不答
        if (!api || !getPluginPanels().loaded) return undefined;
        if (menuAt.current.busy) {
          // 菜单正在换档：版面每帧在变，这时加面板会打断动画。留最后一个，换完档补上；跟随的不留
          if (request.source !== "follow") heldOpen.current = { request, plugins };
          return undefined;
        }
        return routeOpen(api, request, plugins);
      },
      closeActive: () => {
        const api = apiRef.current;
        if (!api) return false;
        const action = resolveCloseAction(snapshotDock(api, getLastContentPanelId(api)));
        if (action.kind !== "close-group") return false;
        return closeContentGroup(api, action.groupId, markAfterChange);
      },
    };
  }, [controls, markAfterChange, settle]);

  return (
    <div data-dock="" className="relative z-[1] h-full" ref={hostRef}>
      <DockviewReact
        components={COMPONENTS}
        defaultTabComponent={EmptyTab}
        leftHeaderActionsComponent={GroupTitleHeader}
        rightHeaderActionsComponent={GroupRightActions}
        disableTabsOverflowList={true}
        dndEdges={false}
        onReady={onReady}
        theme={{
          name: "deskmate",
          className: "dockview-theme-deskmate",
          gap: 1,
          dndOverlayMounting: "absolute",
          dndPanelOverlay: "group",
        }}
      />
    </div>
  );
}
