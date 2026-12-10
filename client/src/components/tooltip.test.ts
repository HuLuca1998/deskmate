import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { normalizeTip, TIP_COLLISION_PADDING, TIP_DELAY, TIP_SIDE_OFFSET, TIP_TIMEOUT } from "./tooltip.ts";

const css = fs.readFileSync(path.join(import.meta.dirname, "../motion.css"), "utf8");

test("normalizeTip：空文案返回 null，非空文案裁剪空白并规范化快捷键", () => {
  assert.equal(normalizeTip(undefined), null);
  assert.equal(normalizeTip(""), null);
  assert.equal(normalizeTip("   \t\n "), null);
  assert.deepEqual(normalizeTip("  关闭  "), { text: "关闭" });
  assert.deepEqual(normalizeTip("文件", "   "), { text: "文件" });
  assert.deepEqual(normalizeTip(" 文件 ", " ⌘1 "), { text: "文件", shortcut: "⌘1" });
});

test("Tooltip 常量符合规范：有首个延迟、有组内切换窗口、不贴边且不超出视口", () => {
  assert.ok(TIP_DELAY >= 250 && TIP_DELAY <= 600, `TIP_DELAY=${TIP_DELAY}`);
  assert.ok(TIP_TIMEOUT >= 200 && TIP_TIMEOUT <= 800, `TIP_TIMEOUT=${TIP_TIMEOUT}`);
  assert.ok(TIP_SIDE_OFFSET >= 4, `TIP_SIDE_OFFSET=${TIP_SIDE_OFFSET}`);
  assert.ok(TIP_COLLISION_PADDING >= 6, `TIP_COLLISION_PADDING=${TIP_COLLISION_PADDING}`);
});

test("motion.css 含统一提示动效、触屏 44px 点击保底与触屏悬停显现契约", () => {
  assert.match(css, /\.dm-tooltip\s*\{[\s\S]*transform-origin:\s*var\(--transform-origin\)/);
  assert.match(css, /\.dm-tooltip\s*\{[\s\S]*transition-duration:\s*var\(--dur-2\)/);
  assert.match(css, /\.dm-tooltip\[data-ending-style\]\s*\{[\s\S]*calc\(var\(--dur-2\) \* 0\.6\)/);
  assert.match(css, /\.dm-tooltip\[data-instant\]\s*\{[\s\S]*transition-duration:\s*0ms/);
  assert.match(css, /\.dm-touch-target::after\s*\{[\s\S]*44px/);
  assert.match(css, /@media \(hover: none\), \(pointer: coarse\)[\s\S]*\.dm-hover-reveal/);
});
