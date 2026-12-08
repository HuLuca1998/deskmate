import assert from "node:assert/strict";
import { test } from "node:test";
import { Puzzle } from "lucide-react";
import { getPluginPanels, PANEL_IDS, panelMeta, setPluginPanels, subscribePluginPanels } from "./panels.ts";

test("插件面板表：没取到插件列表前是 loaded=false；填进来后能按名字认出，订着的会被通知", () => {
  assert.equal(getPluginPanels().loaded, false);
  assert.equal(panelMeta("pluginHelloMain"), undefined);
  let told = 0;
  const off = subscribePluginPanels(() => told++);
  setPluginPanels([
    { id: "pluginHelloMain", icon: Puzzle, plugin: { id: "hello", src: "deskmate-plugin://hello/index.html" } },
  ]);
  assert.equal(told, 1);
  assert.equal(getPluginPanels().loaded, true);
  assert.equal(panelMeta("pluginHelloMain")?.plugin?.id, "hello");
  assert.equal(panelMeta("home")?.id, "home", "自带的面板照样认");
  assert.equal(panelMeta("sessions")?.id, "sessions", "不在菜单里列的「对话」页也认");
  assert.ok(PANEL_IDS.includes("sessions"), "存下来的版面里有「对话」页时放行");
  setPluginPanels([
    { id: "pluginHelloMain", icon: Puzzle, plugin: { id: "hello", src: "deskmate-plugin://hello/index.html" } },
  ]);
  assert.equal(told, 1, "一样的再填一次不通知");
  setPluginPanels([
    {
      id: "pluginHelloMain",
      icon: Puzzle,
      plugin: { id: "hello", src: "deskmate-plugin://hello/index.html", error: { reason: "crashed", retryAt: 100 } },
    },
  ]);
  assert.equal(told, 2, "插件进入出错态要通知");
  assert.deepEqual(panelMeta("pluginHelloMain")?.plugin?.error, { reason: "crashed", retryAt: 100 });
  setPluginPanels([
    {
      id: "pluginHelloMain",
      icon: Puzzle,
      plugin: { id: "hello", src: "deskmate-plugin://hello/index.html", error: { reason: "crashed" } },
    },
  ]);
  assert.equal(told, 3, "retryAt 清除（停在出错态）也要通知");
  setPluginPanels([]);
  assert.equal(told, 4);
  assert.equal(panelMeta("pluginHelloMain"), undefined, "插件没了就认不出");
  off();
  setPluginPanels([{ id: "pluginOtherMain", icon: Puzzle }]);
  assert.equal(told, 4, "停订之后不再通知");
});
