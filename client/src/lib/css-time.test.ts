import assert from "node:assert/strict";
import { test } from "node:test";
import { toMs } from "./css-time.ts";

test("CSS 时长换成毫秒：ms、s、压缩过的 .34s 都认；认不出给 0", () => {
  assert.equal(toMs("340ms"), 340);
  assert.equal(toMs(" .34s "), 340);
  assert.equal(toMs("0.48s"), 480);
  assert.equal(toMs("1.2S"), 1200);
  assert.equal(toMs("120"), 120);
  assert.equal(toMs(""), 0);
  assert.equal(toMs("fast"), 0);
});
