import assert from "node:assert/strict";
import { test } from "node:test";
import { PluginToolHub } from "./plugin-tools.ts";

test("工具只交给最后一个监听者；断开后回退；没人监听回未运行", async () => {
  const hub = new PluginToolHub(() => {});
  const seen: string[] = [];
  const subscribe = (label: string) =>
    hub.subscribe("sample", (e) => {
      seen.push(label);
      hub.answer("sample", {
        callId: e.callId,
        result: { content: [{ type: "text", text: label }] },
      });
    });
  const first = subscribe("first");
  const last = subscribe("last");
  await hub.call("sample", "hello", {});
  assert.deepEqual(seen, ["last"]);
  last();
  await hub.call("sample", "hello", {});
  assert.deepEqual(seen, ["last", "first"]);
  first();
  assert.equal((await hub.call("sample", "hello", {})).isError, true);
});
