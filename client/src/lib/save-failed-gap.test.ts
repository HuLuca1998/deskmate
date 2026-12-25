import assert from "node:assert/strict";
import { test } from "node:test";
import { SAVE_FAILED_GAP_MS, shouldNotifySaveFailed } from "./save-failed-gap.ts";

test("「没存上」的提示限速：第一次提示，间隔内的不再提示，过了间隔再提示", () => {
  assert.equal(shouldNotifySaveFailed(1000, undefined), true);
  assert.equal(shouldNotifySaveFailed(1000 + SAVE_FAILED_GAP_MS - 1, 1000), false);
  assert.equal(shouldNotifySaveFailed(1000 + SAVE_FAILED_GAP_MS, 1000), true);
});
