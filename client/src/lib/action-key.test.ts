import assert from "node:assert/strict";
import { test } from "node:test";
import { actionKey } from "./action-key.ts";
import { ApiError, understood } from "./api-error.ts";

test("写操作的键：参数内容一样就是同一件事（连点只发一次）；带文件、函数的每次都算新的", () => {
  assert.equal(actionKey([{ job: "j1", mode: "now" }]), actionKey([{ job: "j1", mode: "now" }]));
  assert.notEqual(actionKey([{ job: "j1", mode: "now" }]), actionKey([{ job: "j2", mode: "now" }]));
  assert.equal(actionKey([]), actionKey([]));
  assert.notEqual(actionKey([() => 1]), actionKey([() => 1]));
  assert.notEqual(actionKey([new Blob(["a"])]), actionKey([new Blob(["a"])]));
});

test("回来的东西读不懂：当成没取到抛出来，不当成空的往下传", () => {
  assert.deepEqual(understood({ roles: [] }), { roles: [] });
  assert.throws(
    () => understood(undefined),
    (e) => e instanceof ApiError && e.msg === "err.network.offline",
  );
});
