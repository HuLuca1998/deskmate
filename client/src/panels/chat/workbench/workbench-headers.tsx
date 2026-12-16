import type { IDockviewHeaderActionsProps, IDockviewPanelHeaderProps } from "dockview-react";
import { GripVertical, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { WORKBENCH_CHAT } from "../../../../../server/src/contract/workbench.ts";
import { Tip } from "../../../components/tooltip.tsx";
import { useT } from "../../../i18n/use-t.ts";
import { pluginIcon } from "../../../plugins/plugin-icons.ts";
import type { SessionView } from "./views.ts";
import { ViewPicker } from "./workbench-bar.tsx";

/**
 * 工作台工具视图的标题栏与页签头（任务 A 第 2–3 条、C 第 7–8 条）：
 * - 组里只有一个视图时它是「标题」（无页签框、较强字重），关闭按钮放在标签栏最右端（WorkbenchGroupActions）；
 * - 叠了多个视图时变为「页签」，每个页签自带关闭按钮，最右端的关闭按钮自动隐藏（绝不重复出现两处叉）；
 * - 悬停露出抓手图标（GripVertical）和抓手光标，提示可按住拖到别的边或叠成页签。
 */

export interface WorkbenchHeaderContext {
  views: ReadonlyMap<string, SessionView>;
  list: readonly SessionView[];
  close(key: string): void;
  pick(key: string): void;
}

export function WorkbenchTab({ api, scope }: IDockviewPanelHeaderProps & { scope: WorkbenchHeaderContext | null }) {
  const { t } = useT();
  const view = scope?.views.get(api.id);
  const Icon = pluginIcon(view?.icon ?? "");
  const title = view ? t(view.titleKey) : api.id;

  return (
    <div className="dm-wb-tab group/wb-tab flex h-full items-center gap-1.5 pr-1 pl-1.5 text-xs whitespace-nowrap">
      <GripVertical
        aria-hidden
        className="dm-wb-grip size-3 shrink-0 text-muted-foreground opacity-0 transition-opacity duration-(--dur-1) group-hover/wb-tab:opacity-75"
      />
      <Icon className="size-3.5 shrink-0 opacity-80" aria-hidden />
      <span className="max-w-36 truncate">{title}</span>
      <Tip label={t("common:close")} side="bottom">
        <Button
          variant="ghost"
          size="icon-xs"
          className="dm-wb-tab-close dm-touch-target dm-hover-reveal size-6 rounded-sm text-muted-foreground opacity-40 transition-[opacity,color,background-color] duration-(--dur-1) group-hover/wb-tab:opacity-80 hover:bg-secondary hover:text-foreground hover:opacity-100 focus-visible:opacity-100"
          aria-label={t("shell:closePanel", { name: title })}
          // 按下时别让 dockview 当成开始拖页签
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            scope?.close(api.id);
          }}
        >
          <X className="size-3.5" />
        </Button>
      </Tip>
    </div>
  );
}

/**
 * 工具视图组标题栏最右端的动作区：「+」开关别的视图（开回它自己的停靠边）；只有一个视图时再露出关闭按钮（和外层 dockview 同一套规矩），
 * 叠了多个视图时改由每个页签自己的叉关闭。
 */
export function WorkbenchGroupActions({
  containerApi,
  group,
  scope,
}: IDockviewHeaderActionsProps & { scope: WorkbenchHeaderContext | null }) {
  const { t } = useT();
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

  const panels = group.panels;
  const first = panels[0];
  if (!first || first.id === WORKBENCH_CHAT) return null;
  const single = panels.length === 1 ? first : undefined;
  const picker = scope ? (
    <ViewPicker views={scope.list} isOpen={(key) => containerApi.getPanel(key) !== undefined} onPick={scope.pick} />
  ) : null;
  if (!single) return <div className="dm-wb-group-actions flex h-full items-center pr-1">{picker}</div>;

  const view = scope?.views.get(single.id);
  const title = view ? t(view.titleKey) : single.id;

  return (
    <div className="dm-wb-group-actions flex h-full items-center gap-0.5 pr-1">
      {picker}
      <Tip label={t("common:close")} side="bottom">
        <Button
          variant="ghost"
          size="icon-xs"
          className="dm-wb-group-close dm-touch-target dm-hover-reveal size-6 rounded-sm text-muted-foreground opacity-45 transition-[opacity,color,background-color] duration-(--dur-1) hover:bg-secondary hover:text-foreground hover:opacity-100 focus-visible:opacity-100"
          aria-label={t("shell:closePanel", { name: title })}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            scope?.close(single.id);
          }}
        >
          <X className="size-3.5" />
        </Button>
      </Tip>
    </div>
  );
}
