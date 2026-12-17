import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginInfo } from "../../../server/src/contract/plugins/info.ts";
import { readManifest } from "../../../server/src/contract/plugins/manifest.ts";
import { HOME_GRID } from "../panels/home/grid.ts";
import { WidgetRegistry } from "../widgets/registry.ts";
import { pluginTextKey } from "./plugin-text.ts";
import { pluginWidgetSpecs, registerPluginWidgets, type ViewSource } from "./plugin-widgets.ts";

function plugin(id: string, over: Partial<PluginInfo> = {}): PluginInfo {
  const m = readManifest({
    id,
    name: `插件${id}`,
    description: "d",
    version: "1.0.0",
    engines: { deskmate: "^1.0" },
    ui: "dist/ui",
    contributes: {
      widgets: [
        {
          id: "clock",
          title: "时钟",
          description: "几点",
          sizes: [
            [2, 1],
            [11, 2],
            [4, 7],
          ],
        },
        { id: "big", title: "大的", description: "只能首页", sizes: [[10, 6]], places: ["home"] },
        { id: "page", title: "页面", description: "页面组件", sizes: [[4, 3]], page: "w.html" },
      ],
    },
  });
  if (!m.ok) throw new Error(m.errors.join());
  return { manifest: m.manifest, source: "/x", commit: "a".repeat(40), enabled: true, status: "running", ...over };
}

/** 假的缓存：手动放样子、手动通知 */
function source() {
  const data = new Map<string, unknown>();
  const subs = new Map<string, Set<() => void>>();
  const views: ViewSource = {
    get: (id) => data.get(id),
    subscribe: (id, notify) => {
      const set = subs.get(id) ?? new Set();
      set.add(notify);
      subs.set(id, set);
      return () => set.delete(notify);
    },
  };
  const put = (id: string, view: unknown) => {
    data.set(id, view);
    for (const n of subs.get(id) ?? []) n();
  };
  return { views, put };
}

const ctx = { locale: "zh-CN", t: (key: string) => `T(${key})` };

test("首页：开着的插件的每个组件都登记，名字是插件文字的词条键，分组是插件名", () => {
  const { views } = source();
  const specs = pluginWidgetSpecs([plugin("hello")], "home", views);
  assert.deepEqual(
    specs.map((s) => s.id),
    ["hello.clock", "hello.big", "hello.page"],
  );
  assert.equal(specs[0]?.name, pluginTextKey.widgetTitle("hello", "clock"));
  assert.equal(specs[0]?.groupName, "插件hello");
});

test("关着的、出错的、不兼容的插件不登记", () => {
  const { views } = source();
  for (const over of [
    { enabled: false, status: "disabled" as const },
    { status: "error" as const, error: "x" },
    { status: "incompatible" as const },
  ]) {
    assert.equal(pluginWidgetSpecs([plugin("hello", over)], "home", views).length, 0, JSON.stringify(over));
  }
});

test("灵动岛：只要能上岛的，尺寸只留岛上放得下的；页面组件上不了岛", () => {
  const { views } = source();
  const specs = pluginWidgetSpecs([plugin("hello")], "island", views);
  assert.deepEqual(
    specs.map((s) => s.id),
    ["hello.clock"],
  );
  assert.deepEqual(specs[0]?.sizes, [{ w: 2, h: 1 }]);
});

test("数据组件：按种类查过才画；没交、坏的画成写着名字的空卡片；变了会通知", () => {
  const { views, put } = source();
  const clock = pluginWidgetSpecs([plugin("hello")], "home", views)[0];
  assert.ok(clock);
  const size = { w: 2, h: 1 };
  assert.deepEqual(clock.view(size, ctx), { shape: "figure", value: "", caption: `T(${clock.name})` });
  let told = 0;
  const off = clock.subscribe?.(() => told++);
  put("hello.clock", { shape: "figure", value: "12:00" });
  assert.equal(told, 1);
  assert.deepEqual(clock.view(size, ctx), { shape: "figure", value: "12:00" });
  put("hello.clock", { shape: "page", plugin: "x", src: "https://evil" });
  assert.equal(clock.view(size, ctx).shape, "figure", "插件交来的 page 不收");
  put("hello.clock", { shape: "figure", value: 12 });
  assert.equal((clock.view(size, ctx) as { value: string }).value, "");
  off?.();
  put("hello.clock", { shape: "figure", value: "1" });
  assert.equal(told, 3);
});

test("页面组件：地址带上清单的 ui 目录", () => {
  const { views } = source();
  const page = pluginWidgetSpecs([plugin("hello")], "home", views)[2];
  assert.deepEqual(page?.view({ w: 4, h: 3 }, ctx), {
    shape: "page",
    plugin: "hello",
    src: "/plugins/hello/dist/ui/w.html",
  });
});

test("登记：一个登记不上只丢它自己", () => {
  const { views } = source();
  const registry = new WidgetRegistry(HOME_GRID);
  const specs = pluginWidgetSpecs([plugin("hello")], "home", views);
  registry.register({ ...specs[0], id: "hello.clock" } as (typeof specs)[number]);
  registerPluginWidgets(registry, specs);
  assert.deepEqual(
    registry.list().map((s) => s.id),
    ["hello.clock", "hello.big", "hello.page"],
  );
});

test("固定样式组件的格子挂上就报露着、拆掉报关了（插件接口 3.0 的触发器靠它）；页面组件不走这条", () => {
  const { views } = source();
  const log: string[] = [];
  const presence = (p: string, w: string) => {
    log.push(`on ${p}/${w}`);
    return () => log.push(`off ${p}/${w}`);
  };
  const specs = pluginWidgetSpecs([plugin("alpha")], "home", views, presence);
  const clock = specs.find((s) => s.id.endsWith(".clock"));
  assert.ok(clock?.subscribe);
  assert.deepEqual(log, [], "登记时不报");
  const off = clock.subscribe(() => {});
  assert.deepEqual(log, ["on alpha/clock"]);
  off();
  assert.deepEqual(log, ["on alpha/clock", "off alpha/clock"]);
  const page = specs.find((s) => s.id.endsWith(".page"));
  assert.equal(page?.subscribe, undefined);
});
