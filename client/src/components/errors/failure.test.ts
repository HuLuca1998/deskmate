import assert from "node:assert/strict";
import { test } from "node:test";
import { describeError, keysChanged } from "./failure.ts";

test("接住的东西整理成名字和说明：Error、字符串、带 message 的对象、别的", () => {
  assert.deepEqual(describeError(new TypeError("x is undefined")), { name: "TypeError", message: "x is undefined" });
  assert.deepEqual(describeError("boom"), { name: "Error", message: "boom" });
  assert.deepEqual(describeError({ message: "from object" }), { name: "Error", message: "from object" });
  assert.deepEqual(describeError(undefined), { name: "Error", message: "undefined" });
  assert.deepEqual(describeError({ message: 42 }), { name: "Error", message: "[object Object]" });
});

test("太长的说明截断", () => {
  const { message } = describeError(new Error("a".repeat(1000)));
  assert.equal(message.length, 301);
  assert.ok(message.endsWith("…"));
});

test("重试的键：逐个比，长度不同或一边没有也算变了", () => {
  const a = { id: 1 };
  assert.equal(keysChanged(undefined, undefined), false);
  assert.equal(keysChanged(["chat:1", a], ["chat:1", a]), false);
  assert.equal(keysChanged(["chat:1"], ["chat:2"]), true);
  assert.equal(keysChanged(["chat:1"], ["chat:1", "x"]), true);
  assert.equal(keysChanged(undefined, ["chat:1"]), true);
  assert.equal(keysChanged([a], [{ id: 1 }]), true, "按同一个对象比，不比内容");
});
