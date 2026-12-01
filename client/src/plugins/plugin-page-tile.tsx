import { useT } from "../i18n/use-t.ts";
import type { WidgetView } from "../widgets/registry.ts";
import { PluginFrame } from "./plugin-frame.tsx";
import { pluginTextKey } from "./plugin-text.ts";

/**
 * 插件的页面组件在格子里的样子：和别的组件一样的卡片底，里面是插件的页面，
 * 左上角一个淡的小签标着插件名（adr-009 §5：外框由宿主画，标插件名）。小签不接鼠标，不挡页面。
 */
export function PluginPageTile({ view }: { view: Extract<WidgetView, { shape: "page" }> }) {
  const { t } = useT();
  const name = t(pluginTextKey.name(view.plugin));
  return (
    <div className="relative h-full overflow-hidden rounded-tile bg-card shadow-tile">
      <PluginFrame plugin={view.plugin} src={view.src} title={name} />
      <span className="pointer-events-none absolute top-1.5 left-1.5 max-w-[70%] truncate rounded-full bg-background/85 px-1.5 text-[10px] leading-4 text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]">
        {name}
      </span>
    </div>
  );
}
