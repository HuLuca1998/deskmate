import type { IDockviewPanelHeaderProps } from "dockview-react";
import { MessageSquare, X } from "lucide-react";
import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useT } from "../../i18n/use-t.ts";
import { isChatPanelId } from "../../panels/chat/chat-panels.ts";
import {
  getChatPanels,
  getPluginPanels,
  panelMeta,
  panelTitleKey,
  subscribeChatPanels,
  subscribePluginPanels,
} from "./panels.ts";

/**
 * 标签：图标、名字、关闭的叉。组里只有一个面板时它是标题、不是页签，叉收起来、也不能关
 * （用户 2026-12-01：「单个页面不需要有关闭」）。切换由 dockview.css 按结构做。
 */
export function PanelTab({ api }: IDockviewPanelHeaderProps) {
  const { t } = useT();
  // 插件面板与对话面板的图标和名字随各自清单到来或改名而变
  useSyncExternalStore(subscribePluginPanels, getPluginPanels);
  useSyncExternalStore(subscribeChatPanels, getChatPanels);
  const isChat = isChatPanelId(api.id);
  const meta = panelMeta(api.id);
  const title = isChat ? meta?.chat?.title.trim() || t("chat:untitled") : t(panelTitleKey(api.id));
  const Icon = meta?.icon ?? (isChat ? MessageSquare : undefined);
  const waiting = meta?.chat?.status === "waiting";
  return (
    <div className="dm-tab flex h-full items-center gap-1.5 pr-2 pl-[11px] font-medium whitespace-nowrap">
      {Icon ? <Icon className="size-3.5 shrink-0 opacity-80" /> : null}
      <span className={cn(isChat && "max-w-44 truncate")}>{title}</span>
      {waiting ? <i aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" /> : null}
      <Button
        variant="ghost"
        size="icon-xs"
        className="dm-tab-close opacity-40 hover:opacity-100"
        title={t("common:close")}
        aria-label={t("shell:closePanel", { name: title })}
        // 按下时别让 dockview 当成开始拖页签
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          api.close();
        }}
      >
        <X />
      </Button>
    </div>
  );
}
