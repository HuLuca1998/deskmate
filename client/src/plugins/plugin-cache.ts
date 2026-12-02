import type { QueryClient } from "@tanstack/react-query";
import {
  readDesktopCards,
  readDesktopExpanded,
  readPluginList,
  readWidgetViewEvent,
} from "../../../server/src/contract/plugins/info.ts";
import { PLUGIN_ID } from "../../../server/src/contract/plugins/manifest.ts";
import { readSettingsValues } from "../../../server/src/contract/plugins/settings-fields.ts";
import { qk } from "../lib/query-keys.ts";
import type { PluginSettings } from "./plugin-settings.ts";

/** 推送里和插件有关的几种：写进缓存。认不出的丢掉 */
export function applyPluginEvent(
  queryClient: QueryClient,
  type: "plugins.changed" | "plugins.widgetView" | "plugins.settingsChanged" | "plugins.desktopChanged",
  payload: unknown,
): void {
  if (type === "plugins.desktopChanged") {
    queryClient.setQueryData(qk.desktopCards, readDesktopCards(payload));
    queryClient.setQueryData(qk.desktopExpanded, readDesktopExpanded(payload));
    return;
  }
  if (type === "plugins.changed") {
    queryClient.setQueryData(qk.plugins, readPluginList(payload));
    return;
  }
  if (type === "plugins.widgetView") {
    const got = readWidgetViewEvent(payload);
    if (!got) return;
    // 整份还没取过就不写：先写进一项，缓存就当成「已经有了」，整份再也不会去取
    queryClient.setQueryData<Record<string, unknown>>(qk.pluginViews, (old) => {
      if (old === undefined) return undefined;
      const next = { ...old };
      if (got.view === null) delete next[got.widget];
      else next[got.widget] = got.view;
      return next;
    });
    return;
  }
  const r = typeof payload === "object" && payload !== null ? (payload as Record<string, unknown>) : {};
  if (typeof r.id !== "string" || !PLUGIN_ID.test(r.id)) return;
  // 值要按设置项查：这个插件的设置还没取过就不用管，打开设置时会取到最新的
  queryClient.setQueryData<PluginSettings>(qk.pluginSettings(r.id), (old) =>
    old ? { fields: old.fields, values: readSettingsValues(old.fields, r.values) } : old,
  );
}
