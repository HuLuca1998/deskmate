import { useEffect, useRef } from "react";
import { pageUrl } from "../../../server/src/contract/plugins/manifest.ts";
import { type PanelMeta, panelMeta, setPluginPanels } from "../components/shell/panels.ts";
import type { Pins } from "../hooks/use-pins.ts";
import { usePlugins } from "../hooks/use-plugins.ts";
import { pluginIcon } from "./plugin-icons.ts";
import { isPluginPanelId, pluginPanels } from "./plugin-panels.ts";

/**
 * 插件列表 → 外壳的插件面板表（components/shell/panels.ts）。客户端窗口和固定的小窗口各调一次。
 * 给了 pins（只有客户端窗口给）：插件没了，它固定在桌面上的小窗口也放回来（关掉），不留一个打不开的空窗。
 */
export function usePluginPanelSync(pins?: Pins): void {
  const { plugins, loaded } = usePlugins();
  const pinned = pins?.pinned;
  const unpin = useRef(pins?.unpin);
  unpin.current = pins?.unpin;
  /** 已经叫放回的：回复到之前别再叫一次 */
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (!loaded) return;
    const list: PanelMeta[] = pluginPanels(plugins).map((p) => {
      const manifest = plugins.find((x) => x.manifest.id === p.plugin)?.manifest;
      return {
        id: p.id,
        icon: pluginIcon(p.menu.icon),
        plugin: {
          id: p.plugin,
          src: manifest ? pageUrl(manifest, p.menu.page) : "about:blank",
          ...(p.error ? { error: p.error } : {}),
        },
      };
    });
    setPluginPanels(list);
    for (const id of pinned ?? []) {
      if (!isPluginPanelId(id) || panelMeta(id) || asked.current.has(id)) continue;
      asked.current.add(id);
      unpin.current?.(id);
    }
  }, [plugins, loaded, pinned]);
}
