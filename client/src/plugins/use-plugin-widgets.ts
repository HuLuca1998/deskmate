import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef } from "react";
import { listWidgetViews } from "../api/plugins.ts";
import { usePlugins } from "../hooks/use-plugins.ts";
import { qk } from "../lib/query-keys.ts";
import type { WidgetSpec } from "../widgets/registry.ts";
import { isLive } from "./plugin-panels.ts";
import { watchWidgetPresence } from "./plugin-relay.ts";
import { pluginWidgetSpecs, type ViewSource } from "./plugin-widgets.ts";

/** 缓存键的摘要：缓存里每有一条更新都要比一次，别每次现算 */
const VIEWS_HASH = JSON.stringify(qk.pluginViews);

/** 组件的样子在 react-query 的缓存里（推送 plugins.widgetView 写进来）；只在这个组件的那一份变了时通知 */
function viewSource(queryClient: QueryClient): ViewSource {
  const all = () => queryClient.getQueryData<Record<string, unknown>>(qk.pluginViews);
  return {
    get: (widget) => all()?.[widget],
    subscribe: (widget, notify) => {
      let last = all()?.[widget];
      return queryClient.getQueryCache().subscribe((event) => {
        if (event.type !== "updated" || event.query.queryHash !== VIEWS_HASH) return;
        const now = all()?.[widget];
        if (now === last) return;
        last = now;
        notify();
      });
    },
  };
}

/**
 * 一处（首页、灵动岛）该登记的插件组件。插件列表每次推送都是新的一份，
 * 但只有开着的插件、装的提交变了，组件才要重新登记：按这个比，没变就交回上一份，登记处不重建。
 */
export function usePluginWidgets(place: "home" | "island"): readonly WidgetSpec[] {
  const queryClient = useQueryClient();
  const { plugins } = usePlugins();
  const live = plugins.filter(isLive);
  const hasData = live.some((p) => p.manifest.widgets.some((w) => !w.page));
  useQuery({
    queryKey: qk.pluginViews,
    queryFn: listWidgetViews,
    staleTime: Number.POSITIVE_INFINITY,
    enabled: hasData,
  });
  const source = useMemo(() => viewSource(queryClient), [queryClient]);
  const signature = live.map((p) => `${p.manifest.id}@${p.commit}`).join(" ");
  const last = useRef<{ signature: string; specs: readonly WidgetSpec[] } | undefined>(undefined);
  if (last.current?.signature !== signature) {
    last.current = { signature, specs: pluginWidgetSpecs(live, place, source, watchWidgetPresence) };
  }
  return last.current.specs;
}
