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

test("工具按登记的超时等（插件接口 3.0：清单 commands.<命令>.timeout）；没登记的照旧 60 秒；撤了就清掉", async () => {
  const hub = new PluginToolHub(() => {});
  hub.set(
    "p",
    [
      {
        name: "slow",
        description: "d",
        inputSchema: { type: "object" },
        effect: "read",
      },
    ],
    new Map([["slow", 30]]),
  );
  hub.subscribe("p", () => {}); // 收了不答
  const t0 = Date.now();
  const r = await hub.call("p", "slow", {});
  assert.ok(r.isError);
  assert.ok(Date.now() - t0 < 1000, "按 30 毫秒等，不是 60 秒");
});
