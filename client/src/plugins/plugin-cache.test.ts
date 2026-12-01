import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { qk } from "../lib/query-keys.ts";
import { applyPluginEvent } from "./plugin-cache.ts";
import type { PluginSettings } from "./plugin-settings.ts";

const manifest = {
  id: "hello",
  name: "你好",
  description: "d",
  version: "1.0.0",
  engines: { deskmate: "^1.0" },
};

test("plugins.changed：查过的列表写进缓存，坏的项丢掉", () => {
  const q = new QueryClient();
  applyPluginEvent(q, "plugins.changed", {
    plugins: [
      { manifest, source: "/x", commit: "a".repeat(40), enabled: true, status: "idle" },
      { manifest: { id: "BAD" }, source: "/x", commit: "a".repeat(40), enabled: true, status: "idle" },
    ],
  });
  const list = q.getQueryData<unknown[]>(qk.plugins);
  assert.equal(list?.length, 1);
});

test("plugins.widgetView：放进、换掉、撤回；外形不对的不收；整份没取过不写", () => {
  const q = new QueryClient();
  applyPluginEvent(q, "plugins.widgetView", { widget: "hello.clock", view: { shape: "figure", value: "0" } });
  assert.equal(q.getQueryData(qk.pluginViews), undefined, "整份还没取过时不写");
  q.setQueryData(qk.pluginViews, {});
  applyPluginEvent(q, "plugins.widgetView", { widget: "hello.clock", view: { shape: "figure", value: "1" } });
  applyPluginEvent(q, "plugins.widgetView", { widget: "hello.other", view: { shape: "figure", value: "2" } });
  assert.deepEqual(Object.keys(q.getQueryData<object>(qk.pluginViews) ?? {}), ["hello.clock", "hello.other"]);
  applyPluginEvent(q, "plugins.widgetView", { widget: "hello.clock", view: null });
  assert.deepEqual(Object.keys(q.getQueryData<object>(qk.pluginViews) ?? {}), ["hello.other"]);
  applyPluginEvent(q, "plugins.widgetView", { widget: "Hello", view: { shape: "figure" } });
  applyPluginEvent(q, "plugins.widgetView", { widget: "hello.x", view: { value: "no shape" } });
  assert.deepEqual(Object.keys(q.getQueryData<object>(qk.pluginViews) ?? {}), ["hello.other"]);
});

test("plugins.settingsChanged：按缓存里的设置项查值；没取过设置的不管", () => {
  const q = new QueryClient();
  const settings: PluginSettings = {
    fields: [{ key: "greeting", type: "text", label: "问候", default: "你好", maxLength: 5 }],
    values: { greeting: "你好" },
  };
  q.setQueryData(qk.pluginSettings("hello"), settings);
  applyPluginEvent(q, "plugins.settingsChanged", { id: "hello", values: { greeting: "早", extra: 1 } });
  assert.deepEqual(q.getQueryData<PluginSettings>(qk.pluginSettings("hello"))?.values, { greeting: "早" });
  applyPluginEvent(q, "plugins.settingsChanged", { id: "hello", values: { greeting: "太长了太长了" } });
  assert.deepEqual(q.getQueryData<PluginSettings>(qk.pluginSettings("hello"))?.values, { greeting: "你好" });
  applyPluginEvent(q, "plugins.settingsChanged", { id: "other", values: { greeting: "x" } });
  assert.equal(q.getQueryData(qk.pluginSettings("other")), undefined);
  applyPluginEvent(q, "plugins.settingsChanged", { id: "../x", values: {} });
  assert.equal(q.getQueryData(qk.pluginSettings("../x")), undefined);
});

test("plugins.desktopChanged：开着的卡片写进缓存，坏的项丢掉", () => {
  const q = new QueryClient();
  applyPluginEvent(q, "plugins.desktopChanged", { cards: ["hello.card", "BAD", 3, "hello.card"] });
  assert.deepEqual(q.getQueryData(qk.desktopCards), ["hello.card"]);
  applyPluginEvent(q, "plugins.desktopChanged", { cards: [] });
  assert.deepEqual(q.getQueryData(qk.desktopCards), []);
});
