import assert from "node:assert/strict";
import { test } from "node:test";
import { layoutMotion, pinWidth } from "./layout-motion.ts";

/** 像真的元素：钉了宽度后量出来的就是钉的宽度；宽度 0 的是没画出来的 */
const el = (natural: number) => {
  const e = {
    style: { width: "" },
    get offsetWidth() {
      return natural === 0 ? 0 : e.style.width ? Number.parseInt(e.style.width, 10) : natural;
    },
  };
  return e;
};
const clip = (overflow = "auto") => ({ style: { overflow } });

test("版面在动：钉成现在的宽度加最多变宽的量，外面裁掉；到位后放开、裁的还原", () => {
  const e = el(300);
  const c = clip("auto");
  const off = pinWidth(e, c);
  assert.equal(layoutMotion.listening(), true, "订上了");
  layoutMotion.start(40);
  assert.equal(e.style.width, "340px");
  assert.equal(c.style.overflow, "hidden");
  layoutMotion.start(40);
  assert.equal(e.style.width, "340px", "动的时候再来一次不叠加");
  layoutMotion.end();
  assert.equal(e.style.width, "");
  assert.equal(c.style.overflow, "auto");
  layoutMotion.start(-60);
  assert.equal(e.style.width, "300px", "变窄时钉在现在的宽度");
  layoutMotion.end();
  off();
  assert.equal(layoutMotion.listening(), false, "取消订阅");
  layoutMotion.start(40);
  assert.equal(e.style.width, "", "取消后不再钉");
  layoutMotion.end();
});

test("没画出来的（宽度 0）不钉、不裁；没有裁的容器也能钉", () => {
  const hidden = el(0);
  hidden.style.width = "12px";
  const c = clip("visible");
  const off1 = pinWidth(hidden, c);
  const shown = el(200);
  const off2 = pinWidth(shown, null);
  layoutMotion.start(30);
  assert.equal(hidden.style.width, "12px");
  assert.equal(c.style.overflow, "visible");
  assert.equal(shown.style.width, "230px");
  layoutMotion.end();
  assert.equal(hidden.style.width, "12px", "没钉过的放开时也不动");
  assert.equal(shown.style.width, "");
  off1();
  off2();
});
