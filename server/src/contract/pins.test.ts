import assert from "node:assert/strict";
import { test } from "node:test";
import { readPanelId, readPins } from "./pins.ts";

test("面板名：小写开头的字母数字串才收", () => {
  assert.equal(readPanelId("home"), "home");
  assert.equal(readPanelId("chat2"), "chat2");
  for (const bad of [
    "",
    "Home",
    "1home",
    "a-b",
    "../x",
    "x".repeat(40),
    3,
    null,
    undefined,
  ]) {
    assert.equal(readPanelId(bad), undefined, String(bad));
  }
});

test("固定列表：坏项丢掉、去重；外形不对给空表", () => {
  assert.deepEqual(readPins({ panels: ["home", "Bad", "home", 7, "tasks"] }), [
    "home",
    "tasks",
  ]);
  assert.deepEqual(readPins({ panels: "home" }), []);
  assert.deepEqual(readPins(null), []);
  assert.deepEqual(readPins(["home"]), []);
});
