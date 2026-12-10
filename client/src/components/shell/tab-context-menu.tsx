import type { DockviewApi } from "dockview-react";
import { ArrowLeftToLine, ArrowRightToLine, Columns2, CopyX, ListX, Pencil, Pin, PinOff, X } from "lucide-react";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useChatActions } from "../../hooks/use-chat.ts";
import { useT } from "../../i18n/use-t.ts";
import { isDesktop } from "../../lib/platform.ts";
import { sessionIdFromPanel } from "../../panels/chat/chat-panels.ts";
import { closeContentPanels, snapshotGroup, snapshotGroups } from "./headers.tsx";
import { getTabMenuState } from "./panel-tabs.ts";
import { panelMeta } from "./panels.ts";
import { RenameDialog } from "./project-menu-dialogs.tsx";
import type { TabContextMenuRequest, TabStore } from "./tab-menu-context.ts";

/**
 * 外层页签的右键菜单（product.md 第 122 条）：
 * - 复用仓库现成的 DropdownMenu（Base UI Menu），自动支持上下方向键、回车、Esc 与视口防裁切；
 * - 整个 dock 共用一份弹出层，经定位在右键坐标（或键盘焦点页签下方）的隐形锚点展开；
 * - 各项是否可用全部由纯函数 getTabMenuState 决定，组件本身不写关闭范围或置顶规则。
 */

interface TabContextMenuProps {
  apiRef: { current: DockviewApi | undefined };
  store: TabStore;
  request: TabContextMenuRequest | null;
  open: boolean;
  onOpenChange(open: boolean): void;
  onTogglePin(panelId: string): void;
  onSplitRight(panelId: string): void;
  onAfterClose(): void;
}

interface RenameState {
  sessionId: string;
  initial: string;
  open: boolean;
  n: number;
}

export function TabContextMenu({
  apiRef,
  store,
  request,
  open,
  onOpenChange,
  onTogglePin,
  onSplitRight,
  onAfterClose,
}: TabContextMenuProps) {
  const { t } = useT();
  const chatActions = useChatActions();
  const [rename, setRename] = useState<RenameState | null>(null);
  const skipFocusRestoreRef = useRef(false);
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);

  const api = apiRef.current;
  const panel = request && api ? api.getPanel(request.panelId) : undefined;
  const state =
    panel && api
      ? getTabMenuState(snapshotGroup(panel.group), panel.id, snapshotGroups(api), snapshot.pinned)
      : undefined;

  const restoreFocus = useCallback(() => {
    if (skipFocusRestoreRef.current) {
      skipFocusRestoreRef.current = false;
      return;
    }
    const el = request?.returnFocusTo;
    if (el?.isConnected) requestAnimationFrame(() => el.focus());
  }, [request]);

  const handleOpenChange = (nextOpen: boolean) => {
    onOpenChange(nextOpen);
    if (!nextOpen) restoreFocus();
  };

  const runClose = (ids: readonly string[]) => {
    const liveApi = apiRef.current;
    if (!liveApi || !request || ids.length === 0) return;
    skipFocusRestoreRef.current = ids.includes(request.panelId);
    onOpenChange(false);
    closeContentPanels(liveApi, ids, request.panelId, onAfterClose);
  };

  const handleRenameClick = () => {
    if (!request) return;
    const sessionId = sessionIdFromPanel(request.panelId);
    if (!sessionId) return;
    const currentTitle = panelMeta(request.panelId)?.chat?.title ?? "";
    skipFocusRestoreRef.current = true;
    onOpenChange(false);
    setRename((prev) => ({
      sessionId,
      initial: currentTitle,
      open: true,
      n: (prev?.n ?? 0) + 1,
    }));
  };

  const closeRename = () => setRename((prev) => (prev ? { ...prev, open: false } : null));

  const submitRename = async (nextTitle: string) => {
    if (!rename) return;
    const updated = await chatActions.update.run(rename.sessionId, { title: nextTitle });
    if (updated) closeRename();
  };

  const anchorStyle = request ? { left: `${request.x}px`, top: `${request.y}px` } : { left: "0px", top: "0px" };

  return (
    <>
      <DropdownMenu key={request?.seq ?? 0} modal={false} open={open && Boolean(state)} onOpenChange={handleOpenChange}>
        <DropdownMenuTrigger
          aria-hidden
          tabIndex={-1}
          style={anchorStyle}
          className="pointer-events-none fixed size-0 border-0 bg-transparent p-0 opacity-0"
        />
        {state && request ? (
          <DropdownMenuContent
            align="start"
            side="bottom"
            sideOffset={2}
            data-tab-context-menu=""
            className="w-auto min-w-52"
          >
            <DropdownMenuItem
              data-tab-menu-action="pin"
              disabled={!state.canPin}
              onClick={() => {
                onOpenChange(false);
                onTogglePin(request.panelId);
              }}
            >
              {state.pinned ? <PinOff /> : <Pin />}
              {t(state.pinned ? "shell:tabMenu.unpin" : "shell:tabMenu.pin")}
            </DropdownMenuItem>
            {state.canRename ? (
              <DropdownMenuItem data-tab-menu-action="rename" onClick={handleRenameClick}>
                <Pencil />
                {t("shell:tabMenu.rename")}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              data-tab-menu-action="split-right"
              disabled={!state.canSplitRight}
              onClick={() => {
                onOpenChange(false);
                onSplitRight(request.panelId);
              }}
            >
              <Columns2 />
              {t("shell:tabMenu.splitRight")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              data-tab-menu-action="close"
              disabled={state.closeSelf.length === 0}
              onClick={() => runClose(state.closeSelf)}
            >
              <X />
              {t("shell:tabMenu.close")}
              {isDesktop ? <DropdownMenuShortcut>⌘W</DropdownMenuShortcut> : null}
            </DropdownMenuItem>
            <DropdownMenuItem
              data-tab-menu-action="close-left"
              disabled={state.closeLeft.length === 0}
              onClick={() => runClose(state.closeLeft)}
            >
              <ArrowLeftToLine />
              {t("shell:tabMenu.closeLeft")}
            </DropdownMenuItem>
            <DropdownMenuItem
              data-tab-menu-action="close-right"
              disabled={state.closeRight.length === 0}
              onClick={() => runClose(state.closeRight)}
            >
              <ArrowRightToLine />
              {t("shell:tabMenu.closeRight")}
            </DropdownMenuItem>
            <DropdownMenuItem
              data-tab-menu-action="close-others"
              disabled={state.closeOthers.length === 0}
              onClick={() => runClose(state.closeOthers)}
            >
              <CopyX />
              {t("shell:tabMenu.closeOthers")}
            </DropdownMenuItem>
            <DropdownMenuItem
              data-tab-menu-action="close-all"
              disabled={state.closeAll.length === 0}
              onClick={() => runClose(state.closeAll)}
            >
              <ListX />
              {t("shell:tabMenu.closeAll")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        ) : null}
      </DropdownMenu>

      {rename ? (
        <RenameDialog
          key={rename.n}
          open={rename.open}
          pending={chatActions.update.pending}
          initial={rename.initial}
          onClose={closeRename}
          onConfirm={(title) => void submitRename(title)}
        />
      ) : null}
    </>
  );
}
