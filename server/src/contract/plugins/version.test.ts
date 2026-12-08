import assert from "node:assert/strict";
import { test } from "node:test";
import { isStrictRange, isVersionRange } from "./version.ts";

test("1.6 安装版本范围：只接受精确三段与两段或三段 ^，旧解析保持宽松", () => {
  for (const good of ["1.6.0", "^1.6", "^1.6.0", "0.0.0", "^0.2"])
    assert.equal(isStrictRange(good), true, good);
  for (const bad of [
    "*",
    ">=1.0",
    ">=1.0.0",
    "~1.6",
    "1",
    "1.6",
    "^1",
    "^1.6.0.1",
    " 1.6.0",
    "1.6.0 ",
  ])
    assert.equal(isStrictRange(bad), false, bad);
  assert.equal(isVersionRange("*"), true);
  assert.equal(isVersionRange(">=1.0"), true);
});
