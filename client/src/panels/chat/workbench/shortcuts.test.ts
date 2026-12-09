import assert from "node:assert/strict";
import { test } from "node:test";
import { matchWorkbenchShortcut, workbenchShortcut } from "./shortcuts.ts";

test("快捷键文案：客户端用 ⌘1…⌘9，浏览器改用 ⌥1…⌥9，超出 9 个为空", () => {
  assert.deepEqual(workbenchShortcut(0, "desktop"), { digit: 1, label: "⌘1" });
  assert.deepEqual(workbenchShortcut(8, "desktop"), { digit: 9, label: "⌘9" });
  assert.equal(workbenchShortcut(9, "desktop"), undefined);
  assert.equal(workbenchShortcut(-1, "desktop"), undefined);

  assert.deepEqual(workbenchShortcut(0, "web"), { digit: 1, label: "⌥1" });
  assert.deepEqual(workbenchShortcut(2, "web"), { digit: 3, label: "⌥3" });
  assert.equal(workbenchShortcut(9, "web"), undefined);
});

test("客户端匹配 ⌘1…⌘9，拒绝其它修饰键组合", () => {
  assert.equal(matchWorkbenchShortcut({ metaKey: true, ctrlKey: false, altKey: false, key: "1" }, "desktop"), 0);
  assert.equal(
    matchWorkbenchShortcut({ metaKey: true, ctrlKey: false, altKey: false, key: "3", code: "Digit3" }, "desktop"),
    2,
  );
  assert.equal(
    matchWorkbenchShortcut({ metaKey: false, ctrlKey: false, altKey: true, key: "1" }, "desktop"),
    undefined,
  );
  assert.equal(
    matchWorkbenchShortcut({ metaKey: true, ctrlKey: false, altKey: false, shiftKey: true, key: "1" }, "desktop"),
    undefined,
  );
  assert.equal(
    matchWorkbenchShortcut({ metaKey: true, ctrlKey: false, altKey: false, key: "0" }, "desktop"),
    undefined,
  );
});

test("浏览器不抢 ⌘1…⌘9，只认 ⌥1…⌥9（兼容 macOS Option 死键 code）并在输入框内让位", () => {
  // ⌘1 在浏览器里属于标签页切换，不拦截
  assert.equal(
    matchWorkbenchShortcut({ metaKey: true, ctrlKey: false, altKey: false, key: "1", code: "Digit1" }, "web"),
    undefined,
  );
  // macOS 上按 ⌥1 时 event.key 是 "¡"，靠 code="Digit1" 仍能识别
  assert.equal(
    matchWorkbenchShortcut({ metaKey: false, ctrlKey: false, altKey: true, key: "¡", code: "Digit1" }, "web"),
    0,
  );
  // 焦点在输入框里时不拦截 ⌥1
  assert.equal(
    matchWorkbenchShortcut(
      { metaKey: false, ctrlKey: false, altKey: true, key: "¡", code: "Digit1", editable: true },
      "web",
    ),
    undefined,
  );
});
