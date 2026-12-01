import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveLocale } from "./language.ts";

test("选了哪种就用哪种", () => {
  assert.equal(resolveLocale("en-US", "zh-CN"), "en-US");
  assert.equal(resolveLocale("zh-CN", "en-GB"), "zh-CN");
});

test("跟随系统：中文（简繁、各地区）用中文，别的用英文", () => {
  for (const system of ["zh-CN", "zh-Hans-CN", "zh-TW", "ZH"]) {
    assert.equal(resolveLocale("system", system), "zh-CN", system);
  }
  for (const system of ["en-US", "ja-JP", "fr", ""]) {
    assert.equal(resolveLocale("system", system), "en-US", system);
  }
});
