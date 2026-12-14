import {
  type DockviewApi,
  type DockviewGroupPanel,
  type IDockviewHeaderActionsProps,
  LocalSelectionTransfer,
  PanelTransfer,
} from "dockview-react";
import { MessageSquare, X } from "lucide-react";
import { type DragEvent, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useT } from "../../i18n/use-t.ts";
import { DUR, EASE } from "../../lib/motion.ts";
import { reducedMotion } from "../../lib/reduced-motion.ts";
import { isChatPanelId } from "../../panels/chat/chat-panels.ts";
import { Tip } from "../tooltip.tsx";
import { setGroupToolsSlot } from "./group-tools.ts";
import { markGroups } from "./mark-groups.ts";
import {
  canCloseContentGroup,
  countContentGroups,
  type DockCloseState,
  type DockGroupSnapshot,
  isContentGroup,
  isContentPanel,
  shouldShowGroupCloseButton,
} from "./panel-close.ts";
import {
  getChatPanels,
  getPluginPanels,
  MENU_PANEL,
  panelMeta,
  panelTitleKey,
  subscribeChatPanels,
  subscribePluginPanels,
} from "./panels.ts";
import { setDockDragging } from "./sidebar-drag.ts";

/** 正在播放关闭淡出动画的面板：避免 120ms 内重复点或同时把最后一栏也关掉 */
const closingByApi = new WeakMap<DockviewApi, Set<string>>();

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
export function snapshotDock(api: DockviewApi, lastContentPanelId?: string): DockCloseState {
  const closing = getClosingSet(api);
  return {
    groups: snapshotGroups(api, closing),
    activeGroupId: api.activeGroup?.id,
    lastContentPanelId,
  };
}

/** 焦点意外退回菜单组时，自动切回剩下内容组当前亮着的那一页（不跳到藏在缓存里的旧面板） */
function ensureContentActive(api: DockviewApi): void {
  if (api.activePanel?.id !== MENU_PANEL) return;
  const contentGroup = api.groups.find((group) => isContentGroup(snapshotGroup(group)));
  const fallback =
    contentGroup?.activePanel && isContentPanel(contentGroup.activePanel.id)
      ? contentGroup.activePanel
      : contentGroup?.panels.find((item) => isContentPanel(item.id));
  fallback?.api.setActive();
}

/**
 * 关闭一整栏内容分组（product.md 第 59、141 条）：
 * - 绝不关菜单组，也不关整窗最后一个内容分组；
 * - 关掉前整组播 120ms 纯 opacity + transform 淡出（减少动态时直接关）；
 * - 关掉后立刻重算 markGroups（贴顶、data-lead、--lead-pad），若焦点退回菜单组则切回剩余内容面板。
 */
export function closeContentGroup(api: DockviewApi, groupId: string, onAfterClose?: () => void): boolean {
  const closing = getClosingSet(api);
  const group = api.groups.find((item) => item.id === groupId);
  if (!group) return false;
  const snap = snapshotGroup(group, closing);
  if (!isContentGroup(snap)) return false;
  if (!canCloseContentGroup(snapshotGroups(api, closing))) return false;

  const panelIds = [...snap.panels];
  const groupEl = group.element;
  const host = groupEl.closest<HTMLElement>("[data-dock]");

  const finishClose = () => {
    const live = api.groups.find((item) => item.id === groupId);
    if (live && isContentGroup(snapshotGroup(live, closing)) && canCloseContentGroup(snapshotGroups(api, closing))) {
      api.removeGroup(live);
      ensureContentActive(api);
    }
    if (onAfterClose) onAfterClose();
    else if (host) markGroups(host);
  };

  if (!reducedMotion() && typeof groupEl.animate === "function") {
    for (const id of panelIds) closing.add(id);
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
        for (const id of panelIds) closing.delete(id);
        finishClose();
        if (groupEl.isConnected) anim.cancel();
      });
    return true;
  }

  finishClose();
  return true;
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
 * 外层 dockview 不画页签（product.md 第 141 条）：页签条由 dockview.css 隐藏，
 * 空组件避免给缓存里看不见的面板挂无用的订阅与 DOM。
 */
export function EmptyTab() {
  return null;
}

/**
 * 分组头部唯一的标题（leftHeaderActionsComponent，product.md 第 141 条）：
 * - 只写这组当前亮着的那个面板的标题，贴顶那一组其余空白都是窗口拖动区；
 * - 标题本身不作为窗口拖动区（no-drag），按住标题可拖动整组挪到别处（dockview 原生组拖动）。
 */
export function GroupTitleHeader({ containerApi, group }: IDockviewHeaderActionsProps) {
  const [, setVersion] = useState(0);

  useEffect(() => {
    const refresh = () => setVersion((n) => n + 1);
    const subs = [
      group.api.onDidActivePanelChange(refresh),
      containerApi.onDidActivePanelChange(refresh),
      containerApi.onDidActiveGroupChange(refresh),
      containerApi.onDidAddPanel(refresh),
      containerApi.onDidRemovePanel(refresh),
      containerApi.onDidMovePanel(refresh),
      containerApi.onDidAddGroup(refresh),
      containerApi.onDidRemoveGroup(refresh),
      containerApi.onDidLayoutFromJSON(refresh),
    ];
    return () => {
      for (const sub of subs) sub.dispose();
    };
  }, [containerApi, group]);

  const activeId = group.activePanel?.id;
  const isContent = activeId !== undefined && isContentPanel(activeId);
  const { title, Icon, waiting, pluginError } = usePanelDisplay(isContent ? activeId : undefined);
  const retrying = pluginError?.retryAt !== undefined;
  const multiGroup = countContentGroups(snapshotGroups(containerApi)) > 1;
  const isGroupActive = !multiGroup || containerApi.activeGroup?.id === group.id;

  if (!isContent) return null;

  const panelTransfer = LocalSelectionTransfer.getInstance<PanelTransfer>();

  const handleDragStart = (event: DragEvent<HTMLDivElement>) => {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", group.id);
    panelTransfer.setData([new PanelTransfer(containerApi.id, group.id, null)], PanelTransfer.prototype);
    setDockDragging(true);
  };

  const handleDragEnd = () => {
    panelTransfer.clearData(PanelTransfer.prototype);
    setDockDragging(false);
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 分组标题是整组拖动手柄，按下顺手激活该分栏
    <div
      data-group-title={activeId}
      draggable
      onPointerDown={() => group.api.setActive()}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      className={cn(
        "dm-group-title flex h-7 max-w-full min-w-0 cursor-grab items-center gap-1.5 rounded-md px-2 text-body font-medium select-none active:cursor-grabbing",
        "transition-colors duration-(--dur-1) hover:bg-secondary/60",
        isGroupActive ? "text-foreground" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {Icon ? (
        <Icon
          aria-hidden
          className={cn(
            "size-3.5 shrink-0",
            pluginError ? (retrying ? "text-warn" : "text-destructive") : "opacity-75",
          )}
        />
      ) : null}
      <span className="truncate">{title}</span>
      {waiting ? <i aria-hidden data-title-waiting="" className="size-1.5 shrink-0 rounded-full bg-primary" /> : null}
      {pluginError ? (
        <i aria-hidden className={cn("size-1.5 shrink-0 rounded-full", retrying ? "bg-warn" : "bg-destructive")} />
      ) : null}
    </div>
  );
}

/**
 * 分组标题栏最右端的关闭叉（rightHeaderActionsComponent，product.md 第 59、141 条）：
 * 窗口里分出多栏时，每一栏右端给一个叉关掉这一栏；只剩最后一组时不给叉，菜单组绝不给叉。
 */
export function GroupRightActions({ containerApi, group }: IDockviewHeaderActionsProps) {
  const { t } = useT();
  const [, setVersion] = useState(0);

  useEffect(() => {
    const refresh = () => setVersion((n) => n + 1);
    const subs = [
      containerApi.onDidAddPanel(refresh),
      containerApi.onDidRemovePanel(refresh),
      containerApi.onDidMovePanel(refresh),
      containerApi.onDidAddGroup(refresh),
      containerApi.onDidRemoveGroup(refresh),
      containerApi.onDidLayoutFromJSON(refresh),
    ];
    return () => {
      for (const sub of subs) sub.dispose();
    };
  }, [containerApi]);

  const showClose = shouldShowGroupCloseButton(snapshotGroup(group), snapshotGroups(containerApi));
  const slotRef = useCallback((el: HTMLDivElement | null) => setGroupToolsSlot(group.id, el), [group.id]);

  return (
    <div className="dm-group-actions flex h-full items-center gap-1">
      {/* 当前面板的工具挂在这里（group-tools.ts） */}
      <div ref={slotRef} data-group-tools={group.id} className="dm-group-tools flex h-full items-center" />
      {showClose ? (
        <Tip label={t("shell:closePane")} side="bottom">
          <Button
            variant="ghost"
            size="icon-xs"
            className="dm-group-close dm-touch-target rounded-sm opacity-45 hover:opacity-100 focus-visible:opacity-100"
            aria-label={t("shell:closePane")}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              closeContentGroup(containerApi, group.id);
            }}
          >
            <X />
          </Button>
        </Tip>
      ) : null}
    </div>
  );
}
