import type {
  DockviewApi,
  DockviewGroupPanel,
  IDockviewHeaderActionsProps,
  IDockviewPanelHeaderProps,
} from "dockview-react";
import { MessageSquare, X } from "lucide-react";
import {
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useT } from "../../i18n/use-t.ts";
import { DUR, EASE } from "../../lib/motion.ts";
import { reducedMotion } from "../../lib/reduced-motion.ts";
import { isChatPanelId } from "../../panels/chat/chat-panels.ts";
import { Tip } from "../tooltip.tsx";
import { markGroups } from "./mark-groups.ts";
import {
  canCloseContentPanel,
  type DockCloseState,
  type DockGroupSnapshot,
  isContentPanel,
  shouldShowGroupCloseButton,
} from "./panel-close.ts";
import { pickSurvivingPanel, pinnedEdgePanelId } from "./panel-tabs.ts";
import {
  getChatPanels,
  getPluginPanels,
  MENU_PANEL,
  panelMeta,
  panelTitleKey,
  subscribeChatPanels,
  subscribePluginPanels,
} from "./panels.ts";
import { useTabMenuChannel, useTabStoreSnapshot } from "./tab-menu-context.ts";

/** 正在播放关闭淡出动画的面板：避免 120ms 内重复点或同时把最后一块也关掉 */
const closingByApi = new WeakMap<DockviewApi, Set<string>>();

/** 触屏长按出页签菜单的时长与位移容差（平板宽度下有页签栏且为触屏输入） */
const LONG_PRESS_MS = 500;
const LONG_PRESS_MOVE_PX = 8;

function getClosingSet(api: DockviewApi): Set<string> {
  let set = closingByApi.get(api);
  if (!set) {
    set = new Set();
    closingByApi.set(api, set);
  }
  return set;
}

export function snapshotGroup(group: DockviewGroupPanel, excludeIds?: ReadonlySet<string>): DockGroupSnapshot {
  const panels = excludeIds
    ? group.panels.map((panel) => panel.id).filter((id) => !excludeIds.has(id))
    : group.panels.map((panel) => panel.id);
  const activeId = group.activePanel?.id;
  return {
    id: group.id,
    panels,
    activePanel: activeId && !excludeIds?.has(activeId) ? activeId : undefined,
  };
}

export function snapshotGroups(api: DockviewApi, excludeIds?: ReadonlySet<string>): DockGroupSnapshot[] {
  return api.groups.map((group) => snapshotGroup(group, excludeIds));
}

/** 采集当前 dockview 状态给纯函数（排除正在淡出中的面板） */
export function snapshotDock(
  api: DockviewApi,
  lastContentPanelId?: string,
  pinned?: ReadonlySet<string>,
): DockCloseState {
  const closing = getClosingSet(api);
  return {
    groups: snapshotGroups(api, closing),
    activeGroupId: api.activeGroup?.id,
    lastContentPanelId,
    pinned,
  };
}

/** 焦点意外退回菜单组时，自动切回剩下的内容面板 */
function ensureContentActive(api: DockviewApi): void {
  if (api.activePanel?.id !== MENU_PANEL) return;
  const fallback = api.panels.find((item) => isContentPanel(item.id));
  fallback?.api.setActive();
}

/**
 * 关闭一个内容面板：
 * - 绝不关菜单组，也不关整窗最后一个内容面板；
 * - 单独一组的面板关掉前做 120ms 纯 opacity + transform 淡出（减少动态时直接关）；
 * - 关掉后立刻重算 markGroups（贴顶、data-lead、--lead-pad），若焦点退回菜单组则切回剩余内容面板。
 */
export function closeContentPanel(api: DockviewApi, panelId: string, onAfterClose?: () => void): boolean {
  if (!isContentPanel(panelId)) return false;
  const closing = getClosingSet(api);
  if (closing.has(panelId)) return false;
  if (!canCloseContentPanel(snapshotGroups(api, closing))) return false;
  const panel = api.getPanel(panelId);
  if (!panel) return false;

  const groupEl = panel.group.element;
  const host = groupEl.closest<HTMLElement>("[data-dock]");

  const finishClose = () => {
    const live = api.getPanel(panelId);
    if (live && canCloseContentPanel(snapshotGroups(api, closing))) {
      live.api.close();
      ensureContentActive(api);
    }
    if (onAfterClose) onAfterClose();
    else if (host) markGroups(host);
  };

  const singleInGroup = panel.group.panels.length === 1;
  if (singleInGroup && !reducedMotion() && typeof groupEl.animate === "function") {
    closing.add(panelId);
    const anim = groupEl.animate(
      [
        { opacity: 1, transform: "scale(1)" },
        { opacity: 0, transform: "scale(0.98)" },
      ],
      { duration: DUR[1], easing: EASE.in, fill: "forwards" },
    );
    void anim.finished
      .catch(() => {})
      .then(() => {
        closing.delete(panelId);
        finishClose();
        if (groupEl.isConnected) anim.cancel();
      });
    return true;
  }

  finishClose();
  return true;
}

/**
 * 批量关闭同一组里的多个内容面板（右键菜单：关闭左侧 / 右侧 / 其他 / 全部）：
 * - 组里还有页签留下：先切到存活页签（避免循环途中把将关的页签白挂载一遍），再在同一帧同步关掉，不逐个淡出拖时间；
 * - 整组全部关掉：整组只播一次 120ms 纯 opacity + transform 淡出，结束后一并关闭。
 */
export function closeContentPanels(
  api: DockviewApi,
  panelIds: readonly string[],
  targetId: string,
  onAfterClose?: () => void,
): boolean {
  const closing = getClosingSet(api);
  const liveIds = panelIds.filter((id) => isContentPanel(id) && !closing.has(id) && api.getPanel(id) !== undefined);
  if (liveIds.length === 0) return false;
  if (liveIds.length === 1) {
    const [only] = liveIds;
    return only ? closeContentPanel(api, only, onAfterClose) : false;
  }

  const firstPanel = api.getPanel(liveIds[0] ?? "");
  if (!firstPanel) return false;
  const group = firstPanel.group;
  const groupEl = group.element;
  const host = groupEl.closest<HTMLElement>("[data-dock]");
  const batchSet = new Set(liveIds);

  const finishBatch = () => {
    const liveGroupSnap = snapshotGroup(group, closing);
    const survivor = pickSurvivingPanel(liveGroupSnap, batchSet, targetId);
    if (survivor) api.getPanel(survivor)?.api.setActive();
    for (const id of liveIds) {
      const live = api.getPanel(id);
      if (live && canCloseContentPanel(snapshotGroups(api, closing))) {
        live.api.close();
      }
    }
    ensureContentActive(api);
    if (onAfterClose) onAfterClose();
    else if (host) markGroups(host);
  };

  const wholeGroupClosing =
    group.panels.every((panel) => batchSet.has(panel.id)) &&
    snapshotGroups(api, closing).reduce((sum, g) => sum + g.panels.filter(isContentPanel).length, 0) > liveIds.length;

  if (wholeGroupClosing && !reducedMotion() && typeof groupEl.animate === "function") {
    for (const id of liveIds) closing.add(id);
    const anim = groupEl.animate(
      [
        { opacity: 1, transform: "scale(1)" },
        { opacity: 0, transform: "scale(0.98)" },
      ],
      { duration: DUR[1], easing: EASE.in, fill: "forwards" },
    );
    void anim.finished
      .catch(() => {})
      .then(() => {
        for (const id of liveIds) closing.delete(id);
        finishBatch();
        if (groupEl.isConnected) anim.cancel();
      });
    return true;
  }

  finishBatch();
  return true;
}

/** ⌘W 命中置顶页签时轻抖提示（纯 transform，200ms，减少动态时跳过位移） */
export function shakeTab(host: HTMLElement | null, panelId: string): void {
  if (!host) return;
  const tabs = host.querySelectorAll<HTMLElement>(".dm-tab[data-panel-tab]");
  const tabEl = [...tabs].find((el) => el.dataset.panelTab === panelId && el.closest("[data-workbench]") === null);
  if (!tabEl) return;
  tabEl.setAttribute("data-pinned-shake", "true");
  setTimeout(() => {
    if (tabEl.isConnected) tabEl.removeAttribute("data-pinned-shake");
  }, DUR[2]);
  if (reducedMotion() || typeof tabEl.animate !== "function") return;
  tabEl.animate(
    [
      { transform: "translateX(0)" },
      { transform: "translateX(-3px)" },
      { transform: "translateX(3px)" },
      { transform: "translateX(-2px)" },
      { transform: "translateX(2px)" },
      { transform: "translateX(0)" },
    ],
    { duration: DUR[2], easing: EASE.outSoft },
  );
}

function usePanelDisplay(panelId: string | undefined) {
  const { t } = useT();
  // 插件面板与对话面板的图标和名字随各自清单到来或改名而变
  useSyncExternalStore(subscribePluginPanels, getPluginPanels);
  useSyncExternalStore(subscribeChatPanels, getChatPanels);
  if (!panelId) return { t, isChat: false, title: "", Icon: undefined, waiting: false, pluginError: undefined };
  const isChat = isChatPanelId(panelId);
  const meta = panelMeta(panelId);
  const title = isChat ? meta?.chat?.title.trim() || t("chat:untitled") : t(panelTitleKey(panelId));
  const Icon = meta?.icon ?? (isChat ? MessageSquare : undefined);
  const waiting = meta?.chat?.status === "waiting";
  const pluginError = meta?.plugin?.error;
  return { t, isChat, title, Icon, waiting, pluginError };
}

/**
 * 标签：图标、名字、关闭的叉（置顶态只留图标、无叉、角标保留状态点，悬停提示写全名）。
 * 组里只有一个未置顶面板时它是标题、不是页签，页签上的叉由 dockview.css 收起来，
 * 改由右侧 GroupRightActions 露出一处叉（product.md 第 59、122 条）。
 */
export function PanelTab({ api, containerApi }: IDockviewPanelHeaderProps) {
  const { t, isChat, title, Icon, waiting, pluginError } = usePanelDisplay(api.id);
  const channel = useTabMenuChannel();
  const { pinned, menuPanelId } = useTabStoreSnapshot();
  const retrying = pluginError?.retryAt !== undefined;
  const isPinned = pinned.has(api.id);
  const isContextOpen = menuPanelId === api.id;
  const groupPanelIds = api.group.panels.map((panel) => panel.id);
  const isPinnedEdge = isPinned && pinnedEdgePanelId(groupPanelIds, pinned) === api.id;

  const touchStateRef = useRef<{
    timer: ReturnType<typeof setTimeout> | undefined;
    pointerId: number | undefined;
    startX: number;
    startY: number;
    suppressUntil: number;
  }>({ timer: undefined, pointerId: undefined, startX: 0, startY: 0, suppressUntil: 0 });

  const cancelLongPress = useCallback(() => {
    const st = touchStateRef.current;
    if (st.timer !== undefined) {
      clearTimeout(st.timer);
      st.timer = undefined;
    }
    st.pointerId = undefined;
  }, []);

  useEffect(() => cancelLongPress, [cancelLongPress]);

  const handleContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    if (!channel || !isContentPanel(api.id)) return;
    event.preventDefault();
    event.stopPropagation();
    if (Date.now() < touchStateRef.current.suppressUntil) return;
    channel.openMenu({ panelId: api.id, x: event.clientX, y: event.clientY });
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    // 右键或 macOS Ctrl+左键只开菜单，绝不触发 dockview 拖动或切页签
    if (event.button === 2 || (event.button === 0 && event.ctrlKey)) {
      event.stopPropagation();
      return;
    }
    if (!channel || !isContentPanel(api.id)) return;
    if (event.pointerType === "touch" && event.isPrimary) {
      cancelLongPress();
      const st = touchStateRef.current;
      st.pointerId = event.pointerId;
      st.startX = event.clientX;
      st.startY = event.clientY;
      st.timer = setTimeout(() => {
        st.timer = undefined;
        st.pointerId = undefined;
        st.suppressUntil = Date.now() + 500;
        channel.openMenu({ panelId: api.id, x: st.startX, y: st.startY });
      }, LONG_PRESS_MS);
    }
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const st = touchStateRef.current;
    if (st.pointerId === undefined || st.pointerId !== event.pointerId) return;
    if (Math.hypot(event.clientX - st.startX, event.clientY - st.startY) > LONG_PRESS_MOVE_PX) {
      cancelLongPress();
    }
  };

  const handleClick = (event: MouseEvent<HTMLDivElement>) => {
    if (Date.now() < touchStateRef.current.suppressUntil) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!channel || !isContentPanel(api.id)) return;
    if ((event.shiftKey && event.key === "F10") || event.key === "ContextMenu") {
      event.preventDefault();
      event.stopPropagation();
      const rect = event.currentTarget.getBoundingClientRect();
      channel.openMenu({
        panelId: api.id,
        x: Math.round(rect.left + 8),
        y: Math.round(rect.bottom + 2),
        returnFocusTo: event.currentTarget,
      });
    }
  };

  const accessibleLabel = isPinned ? t("shell:tabMenu.pinnedLabel", { name: title }) : title;
  const isSelected = api.group.activePanel?.id === api.id;

  return (
    <Tip label={isPinned && !isContextOpen ? title : undefined} side="bottom">
      <div
        role="tab"
        aria-selected={isSelected}
        tabIndex={0}
        aria-label={accessibleLabel}
        data-panel-tab={api.id}
        data-pinned={isPinned ? "true" : undefined}
        data-pinned-edge={isPinnedEdge ? "true" : undefined}
        data-context-open={isContextOpen ? "true" : undefined}
        onContextMenu={handleContextMenu}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={cancelLongPress}
        onPointerCancel={cancelLongPress}
        onDragStart={cancelLongPress}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        className={cn(
          "dm-tab relative flex h-full items-center font-medium whitespace-nowrap outline-none",
          isPinned ? "w-9 justify-center px-0" : "gap-1.5 pr-2 pl-[11px]",
        )}
      >
        {Icon ? (
          <Icon
            className={cn(
              "size-3.5 shrink-0",
              pluginError ? (retrying ? "text-warn" : "text-destructive") : isPinned ? "opacity-90" : "opacity-80",
            )}
          />
        ) : null}
        {isPinned ? null : <span className={cn(isChat && "max-w-44 truncate")}>{title}</span>}
        {waiting ? (
          <i
            aria-hidden
            data-tab-waiting=""
            className={cn(
              "size-1.5 shrink-0 rounded-full bg-primary",
              isPinned && "absolute top-1 right-1 ring-1 ring-background",
            )}
          />
        ) : null}
        {pluginError ? (
          <i
            aria-hidden
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              retrying ? "bg-warn" : "bg-destructive",
              isPinned && "absolute top-1 right-1 ring-1 ring-background",
            )}
          />
        ) : null}
        {isPinned ? null : (
          <Tip label={t("common:close")} side="bottom">
            <Button
              variant="ghost"
              size="icon-xs"
              className="dm-tab-close dm-touch-target rounded-sm opacity-40 hover:opacity-100 focus-visible:opacity-100"
              aria-label={t("shell:closePanel", { name: title })}
              // 按下时别让 dockview 当成开始拖页签
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                closeContentPanel(containerApi, api.id);
              }}
            >
              <X />
            </Button>
          </Tip>
        )}
      </div>
    </Tip>
  );
}

/**
 * 分组标签栏最右端的动作区（dockview 的 rightHeaderActionsComponent）：
 * 组里只有一个未置顶内容面板且整窗还有别的内容面板时，在最右端放一个和页签一致的小叉；
 * 组里有多个页签、是菜单组、面板已置顶、或整窗只剩最后一个内容面板时不出现（全组只露一处叉）。
 */
export function GroupRightActions({ containerApi, group }: IDockviewHeaderActionsProps) {
  const [, setVersion] = useState(0);
  const { pinned } = useTabStoreSnapshot();

  useEffect(() => {
    const refresh = () => setVersion((n) => n + 1);
    const subs = [
      containerApi.onDidAddPanel(refresh),
      containerApi.onDidRemovePanel(refresh),
      containerApi.onDidMovePanel(refresh),
      containerApi.onDidLayoutFromJSON(refresh),
    ];
    return () => {
      for (const sub of subs) sub.dispose();
    };
  }, [containerApi]);

  const currentGroup = snapshotGroup(group);
  const singlePanelId = currentGroup.panels.length === 1 ? currentGroup.panels[0] : undefined;
  const { t, title } = usePanelDisplay(singlePanelId);
  const showClose = shouldShowGroupCloseButton(currentGroup, snapshotGroups(containerApi), pinned);

  if (!showClose || !singlePanelId) return null;

  return (
    <div className="dm-group-actions flex h-full items-center">
      <Tip label={t("common:close")} side="bottom">
        <Button
          variant="ghost"
          size="icon-xs"
          className="dm-group-close dm-touch-target rounded-sm opacity-40 hover:opacity-100 focus-visible:opacity-100"
          aria-label={t("shell:closePanel", { name: title })}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            closeContentPanel(containerApi, singlePanelId);
          }}
        >
          <X />
        </Button>
      </Tip>
    </div>
  );
}
