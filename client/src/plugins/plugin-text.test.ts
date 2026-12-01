import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginInfo } from "../../../server/src/contract/plugins/info.ts";
import { readManifest } from "../../../server/src/contract/plugins/manifest.ts";
import { inert, PLUGIN_TEXT_NS, pluginTextKey, registerPluginTexts } from "./plugin-text.ts";

const m = readManifest({
  id: "hello",
  name: "你好 {{owner}}",
  description: "说明 $t(settings:title)",
  version: "1.0.0",
  engines: { deskmate: "^1.0" },
  contributes: {
    menu: [{ id: "main", title: "主页", page: "index.html" }],
    desktop: [{ id: "card", title: "卡片", page: "card.html", width: 320, height: 160 }],
    widgets: [{ id: "clock", title: "时钟", description: "现在几点", sizes: [[2, 1]] }],
    settings: {
      fields: [
        { key: "size", type: "number", label: "字号", default: 14, min: 10, max: 30, unit: "px" },
        {
          key: "line",
          type: "choice",
          label: "第二行",
          default: "next",
          options: [
            { value: "next", label: "下一句" },
            { value: "trans", label: "译文" },
          ],
        },
      ],
    },
  },
});
if (!m.ok) throw new Error(m.errors.join());
const info: PluginInfo = { manifest: m.manifest, source: "/x", commit: "a".repeat(40), enabled: true, status: "idle" };

/** 假的词条库：记下登记了什么 */
function sink() {
  const store = new Map<string, string>();
  return {
    store,
    addResource(lng: string, ns: string, key: string, value: string) {
      store.set(`${lng}|${ns}:${key}`, value);
    },
  };
}

const at = (s: ReturnType<typeof sink>, lng: string, key: string) => s.store.get(`${lng}|${key}`);

test("插件的文字逐项登记成词条，两种语言同一份", () => {
  const s = sink();
  registerPluginTexts(s, ["zh-CN", "en-US"], [info]);
  assert.ok(s.store.size > 0);
  for (const lng of ["zh-CN", "en-US"]) {
    assert.equal(at(s, lng, pluginTextKey.widgetTitle("hello", "clock")), "时钟");
    assert.equal(at(s, lng, pluginTextKey.widgetDescription("hello", "clock")), "现在几点");
    assert.equal(at(s, lng, pluginTextKey.field("hello", "size")), "字号");
    assert.equal(at(s, lng, pluginTextKey.unit("hello", "size")), "px");
    assert.equal(at(s, lng, pluginTextKey.option("hello", "line", "trans")), "译文");
    assert.equal(at(s, lng, pluginTextKey.desktop("hello", "card")), "卡片");
    assert.equal(at(s, lng, "shell:panel.pluginHelloMain"), "主页", "菜单项登记成面板名");
  }
  assert.ok(pluginTextKey.name("hello").startsWith(`${PLUGIN_TEXT_NS}:`));
});

test("插值和嵌套的写法被拆开，显示的字不变", () => {
  const s = sink();
  registerPluginTexts(s, ["zh-CN"], [info]);
  const name = at(s, "zh-CN", pluginTextKey.name("hello")) ?? "";
  const description = at(s, "zh-CN", pluginTextKey.description("hello")) ?? "";
  assert.ok(!name.includes("{{"), name);
  assert.ok(!description.includes("$t("), description);
  assert.equal(name.replaceAll("​", ""), "你好 {{owner}}");
  assert.equal(inert("平常的字"), "平常的字");
});
