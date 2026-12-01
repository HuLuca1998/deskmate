import type { IDockviewPanelProps } from "dockview-react";
import { Puzzle } from "lucide-react";
import { useSyncExternalStore } from "react";
import { getPluginPanels, panelMeta, panelTitleKey, subscribePluginPanels } from "../components/shell/panels.ts";
import { PinGate } from "../components/shell/pinned-placeholder.tsx";
import { useT } from "../i18n/use-t.ts";
import { PluginFrame } from "./plugin-frame.tsx";
import { pluginTextKey } from "./plugin-text.ts";

/**
 * 插件菜单项的面板里画的东西：上面一条宿主画的窄条标着「来自哪个插件」（adr-009 §5，插件的页面冒充不了 app），
 * 下面整块是插件的页面。客户端的面板和固定在桌面的小窗口都用它。
 */
export function PluginPanelBody({ id }: { id: string }) {
  const { t } = useT();
  const store = useSyncExternalStore(subscribePluginPanels, getPluginPanels);
  const meta = panelMeta(id);
  if (!meta?.plugin) {
    // 插件列表还没到：先空着；到了还没有，外壳会把这个面板收掉
    return store.loaded ? (
      <p className="grid h-full place-items-center bg-background text-xs text-muted-foreground">
        {t("plugins:panel.gone")}
      </p>
    ) : (
      <div className="h-full bg-background" />
    );
  }
  const name = t(pluginTextKey.name(meta.plugin.id));
  return (
    <div className="flex h-full flex-col bg-background">
      {/* 宿主画的标记，页面冒充不了 app（adr-009 §5）；收细到 20px、不画分隔线，和页签不成两层抬头（Fable 5.2 第二轮审查） */}
      <div className="flex h-5 shrink-0 items-center gap-1 px-3 text-[10.5px] text-muted-foreground/80 select-none">
        <Puzzle className="size-2.5" aria-hidden />
        <span className="truncate">{t("plugins:frame.from", { name })}</span>
      </div>
      <PluginFrame
        plugin={meta.plugin.id}
        src={meta.plugin.src}
        title={t(panelTitleKey(id))}
        className="min-h-0 flex-1"
      />
    </div>
  );
}

/** dockview 里的插件面板：和首页一样，固定到桌面时这里留一个「固定在桌面上」的占位 */
export function PluginPanelContent({ api }: IDockviewPanelProps) {
  return (
    <PinGate id={api.id}>
      <PluginPanelBody id={api.id} />
    </PinGate>
  );
}
