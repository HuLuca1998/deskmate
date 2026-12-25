import assert from "node:assert/strict";
import { test } from "node:test";
import { startupFailureText } from "./startup.ts";

test("启动失败的对话框：按系统语言出字，带原因和日志在哪；原因太长截短、没有也不空着", () => {
  const zh = startupFailureText(
    "zh-Hans-CN",
    "EACCES: permission denied, mkdir '/x'",
    "/Users/me/.deskmate/logs/main.log",
  );
  assert.match(zh.title, /Deskmate/);
  assert.match(zh.body, /EACCES/);
  assert.match(zh.body, /main\.log/);
  const en = startupFailureText("en-US", "port 47800 in use", undefined);
  assert.equal(en.title, "Deskmate could not start");
  assert.equal(en.body, "port 47800 in use");
  assert.ok(
    startupFailureText("en", "x".repeat(5000), undefined).body.length <= 600,
  );
  assert.notEqual(startupFailureText("en", "  ", undefined).body, "");
});
