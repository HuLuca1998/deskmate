import assert from "node:assert/strict";
import { test } from "node:test";
import { blurAfterMouseClick, shouldDrop } from "./blur-buttons.ts";

const el = (tagName: string, extra: { role?: string; editable?: boolean } = {}) => {
  const out = {
    tagName,
    isContentEditable: extra.editable ?? false,
    blurred: 0,
    contains: (other: unknown) => other === out || other === "inside",
    getAttribute: (name: string) => (name === "role" ? (extra.role ?? null) : null),
    blur() {
      out.blurred++;
    },
  };
  return out;
};

test("鼠标点完放掉按钮上的焦点；键盘点的、焦点已挪走的、输入框、可编辑区、iframe 留着", () => {
  assert.equal(shouldDrop(el("BUTTON")), true);
  assert.equal(shouldDrop(el("A")), true);
  assert.equal(shouldDrop(el("DIV", { role: "tab" })), true);
  assert.equal(shouldDrop(el("SUMMARY")), true);
  assert.equal(shouldDrop(el("DIV", { role: "menuitem" })), true);
  for (const role of ["dialog", "slider", "textbox", "listbox"])
    assert.equal(shouldDrop(el("DIV", { role })), false, `${role} 不放（对话框点空白、滑杆按方向键）`);
  assert.equal(shouldDrop(el("DIV")), false, "不认得的元素不放");
  assert.equal(shouldDrop(el("BUTTON", { role: "slider" })), false, "按 role 算，不按标签");
  for (const keep of ["INPUT", "TEXTAREA", "SELECT", "IFRAME", "BODY"]) assert.equal(shouldDrop(el(keep)), false, keep);
  assert.equal(shouldDrop(el("DIV", { editable: true })), false);
  assert.equal(shouldDrop(null), false);

  const listeners = new Map<string, (e: unknown) => void>();
  const target = {
    addEventListener: (type: string, fn: (e: unknown) => void) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
  };
  const doc: { activeElement: unknown } = { activeElement: el("BUTTON") };
  const off = blurAfterMouseClick(target as never, doc);
  const blurred = () => (doc.activeElement as { blurred: number }).blurred;
  listeners.get("click")?.({ detail: 0, target: doc.activeElement });
  assert.equal(blurred(), 0, "键盘点的（detail 0）留着");
  listeners.get("click")?.({ detail: 1, target: "elsewhere" });
  assert.equal(blurred(), 0, "焦点已经挪到别处（菜单、对话框）的不碰");
  listeners.get("click")?.({ detail: 1, target: "inside" });
  assert.equal(blurred(), 1, "鼠标点的（点在按钮里的图标上也算）放掉了");
  doc.activeElement = el("TEXTAREA");
  listeners.get("click")?.({ detail: 1, target: doc.activeElement });
  assert.equal(blurred(), 0, "输入框留着");
  off();
  assert.equal(listeners.size, 0, "卸得掉");
});
