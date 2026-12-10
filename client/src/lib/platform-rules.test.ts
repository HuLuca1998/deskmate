import assert from "node:assert/strict";
import { test } from "node:test";
import {
  COMPACT_WIDTH,
  hasDesktopFeatures,
  isCompactWidth,
  KEYBOARD_THRESHOLD,
  LIGHTS_END,
  resolveShell,
  topbarFixedEnd,
  visualViewportLayout,
  WEB_BAR_LEFT,
} from "./platform-rules.ts";

test("外壳判定：有 preload 桥是 desktop，否则是 web", () => {
  assert.equal(resolveShell(true), "desktop");
  assert.equal(resolveShell(false), "web");
  // 浏览器里自查时可以点名按客户端来画；别的写法不认，真客户端不受它影响
  assert.equal(resolveShell(false, "desktop"), "desktop");
  assert.equal(resolveShell(false, "web"), "web");
  assert.equal(resolveShell(false, "Desktop"), "web");
  assert.equal(resolveShell(true, "web"), "desktop");
  assert.equal(hasDesktopFeatures("desktop"), true);
  assert.equal(hasDesktopFeatures("web"), false);
});

test("窄屏断点：严格小于 COMPACT_WIDTH（720）才算窄", () => {
  assert.equal(isCompactWidth(390), true);
  assert.equal(isCompactWidth(COMPACT_WIDTH - 1), true);
  assert.equal(isCompactWidth(COMPACT_WIDTH), false);
  assert.equal(isCompactWidth(820), false);
  assert.equal(isCompactWidth(1280), false);
  assert.equal(isCompactWidth(Number.NaN), false);
});

test("顶部栏左端固定区：客户端留红绿灯，浏览器不留 86px 空白", () => {
  assert.equal(topbarFixedEnd("desktop"), LIGHTS_END + 34);
  assert.equal(topbarFixedEnd("web"), WEB_BAR_LEFT + 34);
  assert.ok(topbarFixedEnd("desktop") - topbarFixedEnd("web") === LIGHTS_END - WEB_BAR_LEFT);
});

test("移动端软键盘可视视口：仅在高度缩减超过阈值时锁高并同步纵向偏移", () => {
  // 地址栏显隐（缩减 <= 80）交回 CSS 100dvh
  assert.equal(visualViewportLayout(844, 844, 0), undefined);
  assert.equal(visualViewportLayout(844, 844 - KEYBOARD_THRESHOLD, 0), undefined);
  // 软键盘弹起：锁高到可视高度并保留非负 offsetTop
  assert.deepEqual(visualViewportLayout(844, 510.4, 24.6), { height: 510, offsetTop: 25 });
  assert.deepEqual(visualViewportLayout(844, 500, -10), { height: 500, offsetTop: 0 });
  // 非法值不锁高
  assert.equal(visualViewportLayout(844, 0, 0), undefined);
  assert.equal(visualViewportLayout(Number.NaN, 500, 0), undefined);
});
