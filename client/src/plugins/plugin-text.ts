import type { PluginInfo } from "../../../server/src/contract/plugins/info.ts";
import { pluginPanelId } from "./plugin-panels.ts";

/**
 * 插件给的文字（名字、说明、菜单项、设置项）：外人写的，按纯文本显示，不当 HTML。
 * 界面上取名字的地方（组件库、组件格、标签、菜单、设置行、搜索）都是拿词条的键现翻的，
 * 所以把插件的文字作为词条登记进去，键交给这些地方，它们照常翻，不用各处另开一条「直接给文字」的路。
 * 中英两种语言登记同一份：插件只给一种文字。
 */

/** 插件文字放在这个词条模块里；它不对应 locales 下的文件，只在运行时登记 */
export const PLUGIN_TEXT_NS = "pluginText";

export const pluginTextKey = {
  name: (plugin: string) => `${PLUGIN_TEXT_NS}:${plugin}.name`,
  description: (plugin: string) => `${PLUGIN_TEXT_NS}:${plugin}.description`,
  widgetTitle: (plugin: string, widget: string) => `${PLUGIN_TEXT_NS}:${plugin}.widget.${widget}.title`,
  widgetDescription: (plugin: string, widget: string) => `${PLUGIN_TEXT_NS}:${plugin}.widget.${widget}.description`,
  view: (plugin: string, view: string) => `${PLUGIN_TEXT_NS}:${plugin}.view.${view}.title`,
  desktop: (plugin: string, card: string) => `${PLUGIN_TEXT_NS}:${plugin}.desktop.${card}.title`,
  field: (plugin: string, key: string) => `${PLUGIN_TEXT_NS}:${plugin}.field.${key}.label`,
  unit: (plugin: string, key: string) => `${PLUGIN_TEXT_NS}:${plugin}.field.${key}.unit`,
  option: (plugin: string, key: string, value: string) => `${PLUGIN_TEXT_NS}:${plugin}.field.${key}.option.${value}`,
};

/**
 * 词条的翻译会做插值（{{x}}）和嵌套（$t(键)）：插件的文字里要是带着这两种写法，
 * 会被当成指令换成别的字（比如套出 app 自己的词条）。插一个看不见的零宽字符把它们拆开，显示不变。
 */
export function inert(text: string): string {
  return text.replaceAll("{{", "{​{").replaceAll("$t(", "$​t(");
}

/** i18next 里用得到的那一个方法；测试里拿假的来记 */
export interface TextSink {
  addResource(lng: string, ns: string, key: string, value: string): unknown;
}

/** 键去掉模块前缀，addResource 要的是模块和路径分开 */
const path = (key: string) => key.slice(key.indexOf(":") + 1);

/** 把插件列表里的文字都登记进去（装了、更新了就再登记一次，覆盖旧的） */
export function registerPluginTexts(sink: TextSink, locales: readonly string[], plugins: readonly PluginInfo[]): void {
  const put = (key: string, text: string) => {
    for (const lng of locales) sink.addResource(lng, PLUGIN_TEXT_NS, path(key), inert(text));
  };
  for (const { manifest: m } of plugins) {
    put(pluginTextKey.name(m.id), m.name);
    put(pluginTextKey.description(m.id), m.description);
    for (const w of m.widgets) {
      put(pluginTextKey.widgetTitle(m.id, w.id), w.title);
      put(pluginTextKey.widgetDescription(m.id, w.id), w.description);
    }
    for (const d of m.desktop) put(pluginTextKey.desktop(m.id, d.id), d.title);
    for (const v of m.views ?? []) put(pluginTextKey.view(m.id, v.id), v.title);
    for (const f of m.settings.fields) {
      put(pluginTextKey.field(m.id, f.key), f.label);
      if (f.type === "number" && f.unit) put(pluginTextKey.unit(m.id, f.key), f.unit);
      if (f.type === "choice") for (const o of f.options) put(pluginTextKey.option(m.id, f.key, o.value), o.label);
    }
    // 面板的名字由外壳按 shell:panel.<面板> 现翻（components/shell/panels.ts），插件的菜单项也登记在那里
    for (const menu of m.menu) {
      for (const lng of locales)
        sink.addResource(lng, "shell", `panel.${pluginPanelId(m.id, menu.id)}`, inert(menu.title));
    }
  }
}
