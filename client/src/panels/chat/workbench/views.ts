import type { OpenTarget } from "../../../../../server/src/contract/open.ts";
import type { PluginInfo } from "../../../../../server/src/contract/plugins/info.ts";
import { pageUrl } from "../../../../../server/src/contract/plugins/manifest.ts";
import { type Dock, pickViewOpener, viewKey, viewUrl } from "../../../../../server/src/contract/workbench.ts";
import { isLive } from "../../../plugins/plugin-panels.ts";
import { pluginTextKey } from "../../../plugins/plugin-text.ts";

/**
 * 对话的工作台里能开哪些视图（docs/adr-023-会话工作台.md §3.1）：开着的会话插件在清单里声明的 views，
 * 按插件列表的顺序、清单里的顺序。宿主不认识任何插件，只照清单列。
 */
export interface SessionView {
  /** 工作台里的面板名：<插件>/<视图> */
  key: string;
  plugin: string;
  view: string;
  icon: string;
  /** 名字的词条键（插件的文字登记成词条，plugins/plugin-text.ts） */
  titleKey: string;
  /** 清单里的默认停靠边 */
  dock: Dock;
  /** 页面地址，还没带上对话和项目 */
  page: string;
}

export function sessionViews(plugins: readonly PluginInfo[]): SessionView[] {
  const out: SessionView[] = [];
  for (const p of plugins) {
    if (!isLive(p)) continue;
    for (const v of p.manifest.views ?? []) {
      out.push({
        key: viewKey(p.manifest.id, v.id),
        plugin: p.manifest.id,
        view: v.id,
        icon: v.icon,
        titleKey: pluginTextKey.view(p.manifest.id, v.id),
        dock: v.dock,
        page: pageUrl(p.manifest, v.page),
      });
    }
  }
  return out;
}

/** 这个对话里这个视图的页面地址 */
export const viewSrc = (v: SessionView, session: string, project: string) =>
  viewUrl(v.page, { view: v.view, session, project });

/** 送「打开」目标时认页面的钥匙（plugins/open-bus.ts）：同一个视图在每个对话里各是一个页面 */
export const viewOpenKey = (session: string, key: string) => `${session}:${key}`;

/** 这个「打开」的目标在工作台里归哪个视图（adr-023 §3.5）：开着的会话插件里第一个声明了能处理的 */
export const viewOpener = (plugins: readonly PluginInfo[], target: OpenTarget) =>
  pickViewOpener(
    plugins.filter(isLive).map((p) => p.manifest),
    target,
  );
