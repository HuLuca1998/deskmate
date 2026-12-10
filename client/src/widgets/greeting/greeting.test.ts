import assert from "node:assert/strict";
import { test } from "node:test";
import { GREETING, greetingKey } from "./greeting.ts";

test("问候按钟点分五段，边界落在后一段", () => {
  assert.equal(greetingKey(0), "widgets:greeting.night");
  assert.equal(greetingKey(4), "widgets:greeting.night");
  assert.equal(greetingKey(5), "widgets:greeting.morning");
  assert.equal(greetingKey(11), "widgets:greeting.noon");
  assert.equal(greetingKey(13), "widgets:greeting.afternoon");
  assert.equal(greetingKey(18), "widgets:greeting.evening");
  assert.equal(greetingKey(23), "widgets:greeting.evening");
});

test("问候组件：返回按时段问候与格式化后的今天日期，只放首页，兼容 8×2 / 12×2 / 16×2", () => {
  assert.equal(GREETING.id, "demo.greeting");
  assert.deepEqual(GREETING.places, ["home"]);
  assert.deepEqual(GREETING.sizes[0], { w: 8, h: 2 });
  assert.ok(GREETING.sizes.some((s) => s.w === 16 && s.h === 2));
  const view = GREETING.view({ w: 8, h: 2 }, { locale: "zh-CN", t: (k) => k });
  assert.equal(view.shape, "heading");
  assert.match(view.title, /^widgets:greeting\.(night|morning|noon|afternoon|evening)$/);
  assert.ok(view.note && /\d{4}/.test(view.note), `应包含年份日期，收到 ${view.note}`);
});
