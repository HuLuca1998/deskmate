import type { IDockviewHeaderActionsProps, IDockviewPanelHeaderProps } from "dockview-react";
import { Pin, X } from "lucide-react";
import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { useDesktopCards, usePlugins } from "../../hooks/use-plugins.ts";
import { useT } from "../../i18n/use-t.ts";
import { isLive } from "../../plugins/plugin-panels.ts";
import { getPluginPanels, MENU_PANEL, panelMeta, panelTitleKey, subscribePluginPanels } from "./panels.ts";
import { useShell } from "./shell-context.ts";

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

/**
 * 标签栏右端：图钉，把这一组亮着的面板固定到桌面（product.md 第 59、70 条）。
 * 若当前是插件菜单面板且该插件声明了专属桌面卡片（manifest.desktop），直接开关其专属双尺寸桌面卡片，
 * 不生硬地把菜单页套壳固定；其余面板走无常驻顶栏的悬浮固定小窗口。
 */
export function RightActions({ activePanel }: IDockviewHeaderActionsProps) {
  const { t } = useT();
  const { pins } = useShell();
  const { plugins } = usePlugins();
  const cards = useDesktopCards();
  useSyncExternalStore(subscribePluginPanels, getPluginPanels);
  if (!activePanel || activePanel.id === MENU_PANEL) return null;
  const id = activePanel.id;
  const pluginId = panelMeta(id)?.plugin?.id;
  const pluginInfo = pluginId ? plugins.find((p) => p.manifest.id === pluginId && isLive(p)) : undefined;
  const desktopCard = pluginInfo?.manifest.desktop[0];

  if (pluginId && desktopCard) {
    const key = `${pluginId}.${desktopCard.id}`;
    const on = cards.open.includes(key);
    const label = t(on ? "shell:pin.unpin" : "shell:pin.pin");
    return (
      <div className="dm-actions flex h-full items-center pr-0.5">
        <Button
          variant="ghost"
          size="icon-sm"
          className={on ? "text-primary" : "text-muted-foreground"}
          aria-pressed={on}
          title={label}
          aria-label={label}
          onClick={() => cards.set(pluginId, desktopCard.id, !on)}
        >
          <Pin fill={on ? "currentColor" : "none"} />
        </Button>
      </div>
    );
  }

  const on = pins.pinned.includes(id);
  const label = t(on ? "shell:pin.unpin" : "shell:pin.pin");
  return (
    <div className="dm-actions flex h-full items-center pr-0.5">
      <Button
        variant="ghost"
        size="icon-sm"
        className={on ? "text-primary" : "text-muted-foreground"}
        aria-pressed={on}
        title={label}
        aria-label={label}
        onClick={() => (on ? pins.unpin(id) : pins.pin(id))}
      >
        <Pin fill={on ? "currentColor" : "none"} />
      </Button>
    </div>
  );
}
