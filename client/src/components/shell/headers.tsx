import type { IDockviewHeaderActionsProps, IDockviewPanelHeaderProps } from "dockview-react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useT } from "../../i18n/use-t.ts";
import { panelMeta, panelTitleKey } from "./panels.ts";

/**
 * 标签：图标、名字、关闭的叉。组里只有一个面板时它是标题、不是页签，叉收起来，
 * 关闭交给标签栏右端那一个按钮——同时只露一处（docs/rules/06-ui.md §4）。切换由 dockview.css 按结构做。
 */
export function PanelTab({ api }: IDockviewPanelHeaderProps) {
  const { t } = useT();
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

/** 标签栏右端：组里只有一个面板时显示「关闭」 */
export function RightActions({ activePanel }: IDockviewHeaderActionsProps) {
  const { t } = useT();
  const title = activePanel ? t(panelTitleKey(activePanel.id)) : "";
  return (
    <div className="dm-actions flex h-full items-center pr-0.5">
      <Button
        variant="ghost"
        size="icon-sm"
        className="dm-actions-close text-muted-foreground"
        title={t("common:close")}
        aria-label={t("shell:closePanel", { name: title })}
        onClick={() => activePanel?.api.close()}
      >
        <X />
      </Button>
    </div>
  );
}
