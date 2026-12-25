import assert from "node:assert/strict";
import { test } from "node:test";
import { topOverlay } from "./top-overlay.ts";

const el = (attrs: Record<string, string>) => ({ getAttribute: (k: string) => attrs[k] ?? null, id: attrs.id });
const doc = (list: ReturnType<typeof el>[]) => ({ querySelectorAll: () => list });

test("最上面那层：取最后挂上的、还开着的对话框或菜单；正在收的、藏着的不算；一层都没有回 undefined", () => {
  assert.equal(topOverlay(doc([])), undefined);
  const a = el({ id: "a", role: "dialog", "data-state": "open" });
  const b = el({ id: "b", role: "alertdialog", "data-state": "open" });
  const closing = el({ id: "c", role: "dialog", "data-state": "closed" });
  const hidden = el({ id: "h", role: "menu", "aria-hidden": "true" });
  assert.equal(topOverlay(doc([a])), a);
  assert.equal(topOverlay(doc([a, b])), b, "对话框里又弹了确认框：先关确认框");
  assert.equal(topOverlay(doc([a, b, closing, hidden])), b);
  assert.equal(topOverlay(doc([closing, hidden])), undefined);
  const leaving = el({ id: "l", role: "dialog", "data-closed": "", "data-ending-style": "" });
  assert.equal(topOverlay(doc([a, leaving])), a, "另一套控件库正在收的那层也不算");
});
