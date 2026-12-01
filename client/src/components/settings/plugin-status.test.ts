import assert from "node:assert/strict";
import { test } from "node:test";
import { statusText } from "./plugin-status.ts";

/** 假的翻译：键和参数原样拼出来，看得出翻的是哪个键 */
const t = (key: string, params?: Record<string, unknown>) => (params ? `${key}${JSON.stringify(params)}` : key);

test("插件状态：正常的几种按状态取词条", () => {
  assert.equal(statusText({ status: "running" }, t), "plugins:status.running");
  assert.equal(statusText({ status: "disabled" }, t), "plugins:status.disabled");
  assert.equal(statusText({ status: "incompatible" }, t), "plugins:status.incompatible");
});

test("插件状态：出错的带原因，词条键翻成句子、英文短句原样放", () => {
  assert.equal(statusText({ status: "error" }, t), "plugins:status.error");
  assert.equal(
    statusText({ status: "error", error: "err.plugin.badManifest" }, t),
    'plugins:status.errorWith{"reason":"messages:err.plugin.badManifest{\\"fields\\":\\"\\"}"}',
  );
  assert.equal(
    statusText({ status: "error", error: "not responding" }, t),
    'plugins:status.errorWith{"reason":"not responding"}',
  );
});
