import { ISLAND_GRID_LIMITS } from "../../../server/src/contract/island.ts";
import { type PluginInfo, widgetIdOf } from "../../../server/src/contract/plugins/info.ts";
import { pageUrl } from "../../../server/src/contract/plugins/manifest.ts";
import type { CellSize } from "../panels/home/grid.ts";
import { readWidgetView } from "../widgets/read-view.ts";
import type { WidgetRegistry, WidgetSpec, WidgetView } from "../widgets/registry.ts";
import { isLive } from "./plugin-panels.ts";
import { pluginTextKey } from "./plugin-text.ts";

/**
 * 开着的插件交的组件 → 组件登记处的 WidgetSpec（docs/adr-009-外来插件与热安装.md §5）。
 * 数据组件：样子来自插件经推送交来的数据，画之前按种类查（widgets/read-view.ts），没交、坏了画成空的占位。
 * 页面组件：沙箱 iframe 里的插件页面，只能放首页（清单检查时已经把 places 收成 ["home"]）。
 */

/** 组件现在的样子从哪来：缓存里取，变了通知（plugins/use-plugin-widgets.ts 接 react-query） */
export interface ViewSource {
  get(widget: string): unknown;
  /** 这个组件的样子变了就调 notify；返回停止的函数 */
  subscribe(widget: string, notify: () => void): () => void;
}

/** 灵动岛上的格子最多多大：岛的登记处按这个查尺寸，放不下的尺寸不登记 */
const ISLAND_MAX = { w: ISLAND_GRID_LIMITS.maxCols, h: ISLAND_GRID_LIMITS.maxRows };

/** 插件还没交内容、交的认不出：一张只写着组件名字的空卡片，不报错 */
const placeholder = (caption: string): WidgetView => ({ shape: "figure", value: "", caption });

/**
 * 一处（首页或灵动岛）该登记的插件组件。presence：格子挂上时开始报「露着」、返回拆掉时报关了的函数
 * （插件接口 3.0 的触发器靠它知道组件有没有人看，plugin-relay.ts 的 watchWidgetPresence）
 */
export function pluginWidgetSpecs(
  plugins: readonly PluginInfo[],
  place: "home" | "island",
  views: ViewSource,
  presence?: (plugin: string, widget: string) => () => void,
): WidgetSpec[] {
  const specs: WidgetSpec[] = [];
  for (const p of plugins) {
    if (!isLive(p)) continue;
    const m = p.manifest;
    for (const w of m.widgets) {
      if (!w.places.includes(place)) continue;
      const sizes: CellSize[] =
        place === "island" ? w.sizes.filter((s) => s.w <= ISLAND_MAX.w && s.h <= ISLAND_MAX.h) : [...w.sizes];
      if (sizes.length === 0) continue;
      const id = widgetIdOf(m.id, w.id);
      const title = pluginTextKey.widgetTitle(m.id, w.id);
      const base = {
        id,
        name: title,
        description: pluginTextKey.widgetDescription(m.id, w.id),
        groupName: m.name,
        sizes,
        places: w.places,
      };
      const page = w.page;
      if (page) {
        const view: WidgetView = { shape: "page", plugin: m.id, src: pageUrl(m, page) };
        specs.push({ ...base, view: () => view });
      } else {
        specs.push({
          ...base,
          view: (_size, ctx) => readWidgetView(views.get(id)) ?? placeholder(ctx.t(title)),
          subscribe: (notify) => {
            const off = views.subscribe(id, notify);
            const gone = presence?.(m.id, w.id);
            return () => {
              off();
              gone?.();
            };
          },
        });
      }
    }
  }
  return specs;
}

/**
 * 登记进去。登记处对自己人写错的组件是抛错的（registry.ts）；插件的组件是外人的，
 * 一个登记不上（id 撞了、尺寸放不进格子）只丢它自己，不连累别的。
 */
export function registerPluginWidgets(registry: WidgetRegistry, specs: readonly WidgetSpec[]): void {
  for (const spec of specs) {
    try {
      registry.register(spec);
    } catch {
      // 外人的组件登记不上：跳过它，组件库里不出现，摆法里的那一格照样留着
    }
  }
}
