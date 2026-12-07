import assert from "node:assert/strict";
import { test } from "node:test";
import { closeKeyTarget } from "./close-key.ts";

test("⌘W：客户端在前交给界面关面板，别的窗口在前关那个窗口，没有窗口什么都不做", () => {
  const client = { id: 1 };
  const pinned = { id: 2 };
  assert.equal(closeKeyTarget(client, client), "panel");
  assert.equal(closeKeyTarget(pinned, client), "window");
  assert.equal(closeKeyTarget(pinned, undefined), "window");
  assert.equal(closeKeyTarget(null, client), "none");
  assert.equal(closeKeyTarget(undefined, client), "none");
});
