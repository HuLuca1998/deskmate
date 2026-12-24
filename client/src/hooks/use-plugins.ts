import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import type { PluginInfo } from "../../../server/src/contract/plugins/info.ts";
import { fieldAccepts, type SettingsValue } from "../../../server/src/contract/plugins/settings-fields.ts";
import {
  closeDesktopCard,
  type DesktopCardState,
  deletePlugin,
  getPluginSettings,
  inspectPlugin,
  installPlugin,
  listDesktopState,
  listPlugins,
  openDesktopCard,
  type PluginSettings,
  resizeDesktopCard,
  restartPlugin,
  setPluginEnabled,
  updatePluginSettings,
  upgradePlugin,
} from "../api/plugins.ts";
import { i18n } from "../i18n/index.ts";
import { LOCALES } from "../i18n/language.ts";
import { qk } from "../lib/query-keys.ts";
import { notifySaveFailed } from "../lib/save-failed.ts";
import { registerPluginTexts } from "../plugins/plugin-text.ts";
import { useAction } from "./use-action.ts";

/**
 * 外来插件（docs/adr-009-外来插件与热安装.md）：装了哪些、每个插件的设置、装卸开关。
 * 别处（命令行、别的窗口、插件自己崩了）改的经推送写进缓存（plugins/plugin-cache.ts，由 useEvents 调）。
 */

/** 插件列表；还没取到时 loaded 为 false（这时别把「没有」当成「插件都没了」去收面板） */
export function usePlugins(): {
  plugins: readonly PluginInfo[];
  loaded: boolean;
  /** 清单没取到（不是一个都没装） */
  failed: boolean;
  retrying: boolean;
  retry(): void;
} {
  const { data, isError, isFetching, refetch } = useQuery({
    queryKey: qk.plugins,
    queryFn: listPlugins,
    staleTime: Number.POSITIVE_INFINITY,
  });
  // 插件的文字登记成词条，各处照常按键翻（plugins/plugin-text.ts）；在画之前登记，同一份列表只登记一次
  useMemo(() => {
    if (data) registerPluginTexts(i18n, LOCALES, data);
  }, [data]);
  // 取失败也算「有结论了」（按没有插件画）：不然等它的地方（对话的工作台）会一直空着，对话正文都出不来
  return {
    plugins: data ?? [],
    loaded: data !== undefined || isError,
    failed: isError && data === undefined,
    retrying: isFetching,
    retry: () => void refetch(),
  };
}

/**
 * 一个插件的设置。改的时候先按本地算的画（乐观更新），回复到了以回复为准；
 * 没改上就改回原来的值、限速提示一次，再重取（和 useSettings 一样）。
 */
export function usePluginSettings(id: string): {
  settings: PluginSettings | undefined;
  set(key: string, value: SettingsValue): void;
} {
  const queryClient = useQueryClient();
  const key = qk.pluginSettings(id);
  const { data } = useQuery({
    queryKey: key,
    queryFn: () => getPluginSettings(id),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const set = useCallback(
    (field: string, value: SettingsValue) => {
      const k = qk.pluginSettings(id);
      const current = queryClient.getQueryData<PluginSettings>(k);
      const f = current?.fields.find((x) => x.key === field);
      if (!current || !f || !fieldAccepts(f, value)) return;
      queryClient.setQueryData<PluginSettings>(k, { ...current, values: { ...current.values, [field]: value } });
      updatePluginSettings(id, { [field]: value }).then(
        (saved) => queryClient.setQueryData(k, saved),
        () => {
          queryClient.setQueryData(k, current);
          notifySaveFailed();
          void queryClient.invalidateQueries({ queryKey: k });
        },
      );
    },
    [queryClient, id],
  );
  return { settings: data, set };
}

/** 装、更新、开关、卸载：失败由 useAction 提示；成功了回的列表直接写进缓存（推送晚一点也会到） */
export function usePluginActions() {
  const queryClient = useQueryClient();
  const save = useCallback(
    (list: PluginInfo[] | undefined) => {
      if (list) queryClient.setQueryData(qk.plugins, list);
      return list;
    },
    [queryClient],
  );
  const inspect = useAction(inspectPlugin);
  const upgrade = useAction(upgradePlugin);
  const install = useAction(useCallback((token: string) => installPlugin(token).then(save), [save]));
  const enable = useAction(
    useCallback((id: string, enabled: boolean) => setPluginEnabled(id, enabled).then(save), [save]),
  );
  const remove = useAction(
    useCallback((id: string, keepData: boolean) => deletePlugin(id, keepData).then(save), [save]),
  );
  const restart = useAction(useCallback((id: string) => restartPlugin(id).then(save), [save]));
  return { inspect, upgrade, install, enable, remove, restart };
}

/** 桌面卡片开着哪些、哪些切成了大尺寸（「插件.卡片」），和开、关、切尺寸 */
export function useDesktopCards(): {
  open: readonly string[];
  expanded: readonly string[];
  set(plugin: string, card: string, on: boolean): void;
  setExpanded(plugin: string, card: string, expanded: boolean): void;
} {
  const queryClient = useQueryClient();
  const apply = useCallback(
    (state: DesktopCardState) => {
      queryClient.setQueryData(qk.desktopCards, state.cards);
      queryClient.setQueryData(qk.desktopExpanded, state.expanded);
      return state;
    },
    [queryClient],
  );
  const { data: openData } = useQuery({
    queryKey: qk.desktopCards,
    queryFn: async () => {
      const state = await listDesktopState();
      queryClient.setQueryData(qk.desktopExpanded, state.expanded);
      return state.cards;
    },
    staleTime: Number.POSITIVE_INFINITY,
  });
  const { data: expandedData } = useQuery<string[]>({
    queryKey: qk.desktopExpanded,
    queryFn: async () => (await listDesktopState()).expanded,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const toggle = useAction(
    useCallback(
      (plugin: string, card: string, on: boolean) =>
        (on ? openDesktopCard(plugin, card) : closeDesktopCard(plugin, card)).then(apply),
      [apply],
    ),
  );
  const resize = useAction(
    useCallback(
      (plugin: string, card: string, expanded: boolean) => resizeDesktopCard(plugin, card, expanded).then(apply),
      [apply],
    ),
  );
  return {
    open: openData ?? [],
    expanded: expandedData ?? [],
    set: (plugin, card, on) => void toggle.run(plugin, card, on),
    setExpanded: (plugin, card, expanded) => void resize.run(plugin, card, expanded),
  };
}
