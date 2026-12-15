import assert from "node:assert/strict";
import test from "node:test";
import { focusedFrame, PRESS_EVENTS, pressOnFrameFocus } from "./iframe-press.ts";

function setup(active: unknown) {
  let blur: (() => void) | undefined;
  const win = {
    addEventListener: (_: "blur", fn: () => void) => {
      blur = fn;
    },
    removeEventListener: () => {
      blur = undefined;
    },
  };
  const doc = { activeElement: active };
  const off = pressOnFrameFocus(
    win,
    doc,
    (type) => type,
    (fn) => fn(),
  );
  return { fire: () => blur?.(), off, doc };
}

function element(tagName: string) {
  const got: unknown[] = [];
  return {
    tagName,
    got,
    dispatchEvent: (e: unknown) => {
      got.push(e);
      return true;
    },
  };
}

test("焦点落进 iframe：在它身上按真实点击的顺序补一套按下事件", () => {
  const frame = element("IFRAME");
  const { fire } = setup(frame);
  fire();
  assert.deepEqual(frame.got, [...PRESS_EVENTS]);
});

test("切到别的应用（焦点不在 iframe 上）不补，菜单不该因此关", () => {
  const button = element("BUTTON");
  const { fire } = setup(button);
  fire();
  assert.deepEqual(button.got, []);
  assert.equal(focusedFrame({ activeElement: null }), null);
});

test("卸载后不再补", () => {
  const frame = element("IFRAME");
  const { fire, off } = setup(frame);
  off();
  fire();
  assert.deepEqual(frame.got, []);
});
