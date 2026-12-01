import assert from "node:assert/strict";
import { test } from "node:test";
import { greetingKey } from "./greeting.ts";

test("问候按钟点分五段，边界落在后一段", () => {
  assert.equal(greetingKey(0), "widgets:greeting.night");
  assert.equal(greetingKey(4), "widgets:greeting.night");
  assert.equal(greetingKey(5), "widgets:greeting.morning");
  assert.equal(greetingKey(11), "widgets:greeting.noon");
  assert.equal(greetingKey(13), "widgets:greeting.afternoon");
  assert.equal(greetingKey(18), "widgets:greeting.evening");
  assert.equal(greetingKey(23), "widgets:greeting.evening");
});
