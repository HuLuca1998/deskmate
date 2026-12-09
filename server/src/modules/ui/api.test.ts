import assert from "node:assert/strict";
import { test } from "node:test";
import { EventHub } from "../../http/events-hub.ts";
import { uiApi } from "./api.ts";
import { UiService } from "./service.ts";

test("把「打开」请求转给所有窗口：外形对才转，原样带着来源和对话；不对的报参数错、不转", () => {
  const events = new EventHub();
  const pushed: { type: string; payload: unknown }[] = [];
  events.subscribe((e) => pushed.push({ type: e.type, payload: e.payload }));
  const api = uiApi(new UiService(events));
  const call = (body: unknown) => api.uiOpenTarget({ body } as never);
  const request = {
    target: { kind: "file", project: "p", path: "docs/a.md", line: 3 },
    source: "user",
    session: "s1",
  };
  assert.equal(call({ ...request, extra: 1 }), null);
  assert.deepEqual(pushed, [{ type: "ui.openTarget", payload: request }]);
  for (const bad of [
    null,
    {},
    { ...request, source: "robot" },
    { ...request, target: { kind: "file", project: "p", path: "../x" } },
  ])
    assert.throws(() => call(bad), /invalid|40001/);
  assert.equal(pushed.length, 1);
});
