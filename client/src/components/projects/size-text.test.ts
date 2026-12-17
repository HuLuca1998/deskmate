import assert from "node:assert/strict";
import { test } from "node:test";
import { sizeText } from "./size-text.ts";

test("磁盘大小：KB、MB（10 以下留一位小数）、GB；量不了是空串", () => {
  assert.equal(sizeText(undefined), "");
  assert.equal(sizeText(0), "0 KB");
  assert.equal(sizeText(1023), "1023 KB");
  assert.equal(sizeText(1024), "1.0 MB");
  assert.equal(sizeText(1024 * 9.5), "9.5 MB");
  assert.equal(sizeText(1024 * 250), "250 MB");
  assert.equal(sizeText(1024 * 1024 * 1.5), "1.5 GB");
});
