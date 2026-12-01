import assert from "node:assert/strict";
import { test } from "node:test";
import { readPluginSettings } from "./plugin-settings.ts";

test("插件设置的回复：坏的设置项丢掉，值按设置项查，缺的、坏的用默认", () => {
  const got = readPluginSettings({
    fields: [
      { key: "on", type: "toggle", label: "开", default: false },
      { key: "on", type: "toggle", label: "重复", default: true },
      { key: "bad", type: "slider", label: "不认识", default: 1 },
      { key: "n", type: "number", label: "数", default: 2, min: 0, max: 10, step: 2 },
    ],
    values: { on: "yes", n: 4, ghost: 1 },
  });
  assert.deepEqual(
    got.fields.map((f) => f.key),
    ["on", "n"],
  );
  assert.deepEqual(got.values, { on: false, n: 4 });
});

test("插件设置的回复：外形不对就是空的", () => {
  assert.deepEqual(readPluginSettings(null), { fields: [], values: {} });
  assert.deepEqual(readPluginSettings({ fields: "x" }), { fields: [], values: {} });
});
