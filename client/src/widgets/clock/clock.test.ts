import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOCK } from "./clock.ts";

test("时钟组件：显示秒级 HH:mm:ss，单行不带日期、多行带日期，支持 2×1 / 3×1 / 4×3", () => {
  const ctx = { locale: "zh-CN", t: (k: string) => k };
  const small = CLOCK.view({ w: 2, h: 1 }, ctx);
  assert.equal(small.shape, "figure");
  assert.match(small.value, /^\d{2}:\d{2}:\d{2}$/, `应为 HH:mm:ss，收到 ${small.value}`);
  assert.equal(small.caption, undefined);

  const big = CLOCK.view({ w: 4, h: 3 }, ctx);
  assert.equal(big.shape, "figure");
  assert.match(big.value, /^\d{2}:\d{2}:\d{2}$/);
  assert.ok(big.caption && big.caption.length > 0);
  assert.ok(CLOCK.sizes.some((s) => s.w === 3 && s.h === 1));
});
