import type {
  DockviewApi,
  DockviewGroupPanel,
  IDockviewHeaderActionsProps,
  IDockviewPanelHeaderProps,
} from "dockview-react";
import { MessageSquare, X } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useT } from "../../i18n/use-t.ts";
import { DUR, EASE } from "../../lib/motion.ts";
import { reducedMotion } from "../../lib/reduced-motion.ts";
import { isChatPanelId } from "../../panels/chat/chat-panels.ts";
import { markGroups } from "./mark-groups.ts";
import {
  canCloseContentPanel,
  type DockCloseState,
  type DockGroupSnapshot,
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

/** 正在播放关闭淡出动画的面板：避免 120ms 内重复点或同时把最后一块也关掉 */
const closingByApi = new WeakMap<DockviewApi, Set<string>>();

function getClosingSet(api: DockviewApi): Set<string> {
  let set = closingByApi.get(api);
  if (!set) {
    set = new Set();
    closingByApi.set(api, set);
  }
  return set;
}

function snapshotGroup(group: DockviewGroupPanel, excludeIds?: ReadonlySet<string>): DockGroupSnapshot {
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

function snapshotGroups(api: DockviewApi, excludeIds?: ReadonlySet<string>): DockGroupSnapshot[] {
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
      if (api.activePanel?.id === MENU_PANEL) {
        const fallback = api.panels.find((item) => isContentPanel(item.id));
        fallback?.api.setActive();
      }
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
 * 标签：图标、名字、关闭的叉。组里只有一个面板时它是标题、不是页签，页签上的叉由 dockview.css 收起来，
 * 改由右侧 GroupRightActions 露出一处叉（product.md 第 59 条 2026-12-07）。
 */
export function PanelTab({ api, containerApi }: IDockviewPanelHeaderProps) {
  const { t, isChat, title, Icon, waiting, pluginError } = usePanelDisplay(api.id);
  const retrying = pluginError?.retryAt !== undefined;
  return (
    <div className="dm-tab flex h-full items-center gap-1.5 pr-2 pl-[11px] font-medium whitespace-nowrap">
      {Icon ? (
        <Icon
          className={cn(
            "size-3.5 shrink-0",
            pluginError ? (retrying ? "text-warn" : "text-destructive") : "opacity-80",
          )}
        />
      ) : null}
      <span className={cn(isChat && "max-w-44 truncate")}>{title}</span>
      {waiting ? <i aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" /> : null}
      {pluginError ? (
        <i aria-hidden className={cn("size-1.5 shrink-0 rounded-full", retrying ? "bg-warn" : "bg-destructive")} />
      ) : null}
      <Button
        variant="ghost"
        size="icon-xs"
        className="dm-tab-close opacity-40 hover:opacity-100 focus-visible:opacity-100"
        title={t("common:close")}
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
    </div>
  );
}

/**
 * 分组标签栏最右端的动作区（dockview 的 rightHeaderActionsComponent）：
 * 组里只有一个内容面板且整窗还有别的内容面板时，在最右端放一个和页签一致的小叉；
 * 组里有多个页签、是菜单组、或整窗只剩最后一个内容面板时不出现（全组只露一处叉）。
 */
export function GroupRightActions({ containerApi, group }: IDockviewHeaderActionsProps) {
  const [, setVersion] = useState(0);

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
  const showClose = shouldShowGroupCloseButton(currentGroup, snapshotGroups(containerApi));

  if (!showClose || !singlePanelId) return null;

  return (
    <div className="dm-group-actions flex h-full items-center">
      <Button
        variant="ghost"
        size="icon-xs"
        className="dm-group-close opacity-40 hover:opacity-100 focus-visible:opacity-100"
        title={t("common:close")}
        aria-label={t("shell:closePanel", { name: title })}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          closeContentPanel(containerApi, singlePanelId);
        }}
      >
        <X />
      </Button>
    </div>
  );
}
