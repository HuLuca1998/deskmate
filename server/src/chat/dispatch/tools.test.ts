import assert from "node:assert/strict";
import { test } from "node:test";
import { dispatchActionOf } from "../../contract/chat/dispatch-view.ts";
import { goalTools } from "../../modules/goals/text.ts";
import { kernelTools, T } from "./tools.ts";

test("每个内核工具都认得出派遣卡片的动作：工具改名、加工具时漏改 contract 会红", () => {
  const names = [...Object.values(T), ...goalTools().map((t) => t.name)];
  assert.ok(names.length >= 14, "真读到了工具表");
  for (const name of names)
    assert.ok(dispatchActionOf(name), `${name} 没有对应的卡片动作`);
  // 给 agent 的工具清单和 T 是同一批名字
  for (const t of kernelTools(true))
    assert.ok(dispatchActionOf(t.name), t.name);
});
