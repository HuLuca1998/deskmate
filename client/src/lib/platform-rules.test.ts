import assert from "node:assert/strict";
import { test } from "node:test";
import { hasDesktopFeatures, LIGHTS_END, resolveShell, topbarFixedEnd, WEB_BAR_LEFT } from "./platform-rules.ts";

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

test("顶部栏左端固定区：客户端留红绿灯，浏览器不留 86px 空白", () => {
  assert.equal(topbarFixedEnd("desktop"), LIGHTS_END + 34);
  assert.equal(topbarFixedEnd("web"), WEB_BAR_LEFT + 34);
  assert.ok(topbarFixedEnd("desktop") - topbarFixedEnd("web") === LIGHTS_END - WEB_BAR_LEFT);
});
