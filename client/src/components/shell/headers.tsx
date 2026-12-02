import type { IDockviewPanelHeaderProps } from "dockview-react";
import { X } from "lucide-react";
import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "../../i18n/use-t.ts";
import { getPluginPanels, panelMeta, panelTitleKey, subscribePluginPanels } from "./panels.ts";

/**
 * 标签：图标、名字、关闭的叉。组里只有一个面板时它是标题、不是页签，叉收起来、也不能关
 * （用户 2026-12-01：「单个页面不需要有关闭」）。切换由 dockview.css 按结构做。
 */
export function PanelTab({ api }: IDockviewPanelHeaderProps) {
  const { t } = useT();
  // 插件面板的图标和名字随插件列表到来（重启后先恢复版面、后取到插件列表）：列表变了重画一次
  useSyncExternalStore(subscribePluginPanels, getPluginPanels);
  const meta = panelMeta(api.id);
  const title = t(panelTitleKey(api.id));
  const Icon = meta?.icon;
  return (
    <div className="dm-tab flex h-full items-center gap-1.5 pr-2 pl-[11px] font-medium whitespace-nowrap">
      {Icon ? <Icon className="size-3.5 opacity-80" /> : null}
      <span>{title}</span>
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
