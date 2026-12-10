import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOCK } from "./clock.ts";

test("时钟组件：显示秒级 HH:mm:ss，单行不带日期、多行带日期，支持 4×2 / 4×3 / 2×2 / 3×1 / 2×1", () => {
  const ctx = { locale: "zh-CN", t: (k: string) => k };
  const small = CLOCK.view({ w: 2, h: 1 }, ctx);
  assert.equal(small.shape, "figure");
  assert.match(small.value, /^\d{2}:\d{2}:\d{2}$/, `应为 HH:mm:ss，收到 ${small.value}`);
  assert.equal(small.caption, undefined);

  for (const size of [
    { w: 4, h: 2 },
    { w: 2, h: 2 },
    { w: 4, h: 3 },
  ]) {
    const multi = CLOCK.view(size, ctx);
    assert.equal(multi.shape, "figure");
    assert.match(multi.value, /^\d{2}:\d{2}:\d{2}$/);
    assert.ok(multi.caption && multi.caption.length > 0);
    assert.ok(CLOCK.sizes.some((s) => s.w === size.w && s.h === size.h));
  }
  assert.ok(CLOCK.sizes.some((s) => s.w === 3 && s.h === 1));
});
