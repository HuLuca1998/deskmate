import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FileRef } from "../../../../server/src/contract/chat/attachments.ts";
import { deliverComposerRef, insertRef, onComposerRef } from "./composer-bus.ts";

/** 插件页面加来的 @ 引用（adr-033 §8）：交给哪个输入框、插在哪 */
describe("insertRef", () => {
  it("空的：插 @路径 加一个空格", () => {
    assert.deepEqual(insertRef("", 0, "src/a.ts"), { text: "@src/a.ts ", caret: 10 });
  });
  it("前面不是空白先补空格；后面已有空白就不再补，光标跳过它", () => {
    assert.deepEqual(insertRef("看看 后面", 2, "a.ts"), { text: "看看 @a.ts 后面", caret: 9 });
    assert.deepEqual(insertRef("看看后面", 2, "a.ts"), { text: "看看 @a.ts 后面", caret: 9 });
  });
  it("前面已是空白不补；光标在末尾", () => {
    assert.deepEqual(insertRef("看看 ", 3, "src/"), { text: "看看 @src/ ", caret: 9 });
  });
  it("光标越界按两头算", () => {
    assert.equal(insertRef("ab", 99, "x").text, "ab @x ");
    assert.equal(insertRef("ab", -3, "x").text, "@x ab");
  });
});

describe("deliverComposerRef", () => {
  it("交给登记了这个对话的输入框；注销后不再收", () => {
    const got: FileRef[] = [];
    const off = onComposerRef("s1", (r) => got.push(r));
    assert.equal(deliverComposerRef({ session: "s1", path: "src/", dir: true }), true);
    assert.deepEqual(got, [{ path: "src/", dir: true }]);
    assert.equal(deliverComposerRef({ session: "s2", path: "a.ts" }), false, "别的对话没开着");
    off();
    assert.equal(deliverComposerRef({ session: "s1", path: "a.ts" }), false);
    assert.equal(got.length, 1);
  });
  it("同一对话后挂上的不被先挂的注销带走", () => {
    const a: string[] = [];
    const b: string[] = [];
    const offA = onComposerRef("s", (r) => a.push(r.path));
    const offB = onComposerRef("s", (r) => b.push(r.path));
    offA();
    assert.equal(deliverComposerRef({ session: "s", path: "x.ts" }), true);
    assert.deepEqual([a, b], [[], ["x.ts"]]);
    offB();
  });
  it("来路不明的回答不收：没有对话、路径跑出去、绝对路径、不是对象", () => {
    const got: unknown[] = [];
    const off = onComposerRef("s", (r) => got.push(r));
    for (const bad of [null, "x", { path: "a.ts" }, { session: "s", path: "../a" }, { session: "s", path: "/etc" }])
      assert.equal(deliverComposerRef(bad), false);
    assert.equal(got.length, 0);
    off();
  });
});
