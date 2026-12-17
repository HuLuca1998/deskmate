import type { IDockviewPanelProps } from "dockview-react";
import { useSyncExternalStore } from "react";
import { getPluginPanels, panelMeta, panelTitleKey, subscribePluginPanels } from "../components/shell/panels.ts";
import { PinGate } from "../components/shell/pinned-placeholder.tsx";
import { useT } from "../i18n/use-t.ts";
import { isDesktop } from "../lib/platform.ts";
import { PluginErrorPanel } from "./plugin-error-panel.tsx";
import { PluginFrame } from "./plugin-frame.tsx";

/**
 * 插件菜单项的面板内容：整块铺满插件页面，不叠多余横条（2026-12-02 用户明确要求「都不要，需要很干净的」）。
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
  if (meta.plugin.error) {
    return (
      <PluginErrorPanel
        pluginId={meta.plugin.id}
        error={meta.plugin.error.reason}
        retryAt={meta.plugin.error.retryAt}
      />
    );
  }
  return (
    <div className="h-full bg-background">
      <PluginFrame
        plugin={meta.plugin.id}
        src={meta.plugin.src}
        openKey={id}
        title={t(panelTitleKey(id))}
        className="size-full"
        // 右下角压着外壳的悬浮操作栏（客户端里的面板、固定小窗都有，product.md 第 80 条）：告诉页面让开
        corner={isDesktop}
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
