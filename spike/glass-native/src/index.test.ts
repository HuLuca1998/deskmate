import assert from "node:assert/strict";
import { test } from "node:test";
import { clear, describe, setRegions, setVisible } from "./index";

test("原生模块能加载，并报告这台机器支持什么", () => {
  const info = describe();
  assert.equal(typeof info.glassAvailable, "boolean");
  assert.match(info.osVersion, /^\d+\.\d+\.\d+$/);
});

test("系统版本在 26 及以上时有液态玻璃", () => {
  const info = describe();
  const major = Number(info.osVersion.split(".")[0]);
  assert.equal(info.glassAvailable, major >= 26);
});

test("不是窗口句柄的参数会被拒绝，而不是让进程崩掉", () => {
  const notHandle = "不是句柄" as unknown as Buffer;
  assert.throws(() => setRegions(notHandle, [], "regular", true), TypeError);
  assert.throws(() => setVisible(notHandle, true, 0), TypeError);
  assert.throws(() => clear(notHandle), TypeError);
  assert.throws(
    () => setRegions(Buffer.alloc(0), [], "regular", true),
    TypeError,
  );
  // 全是 0 的 Buffer 相当于空指针
  assert.throws(
    () => setRegions(Buffer.alloc(8), [], "regular", true),
    TypeError,
  );
});
