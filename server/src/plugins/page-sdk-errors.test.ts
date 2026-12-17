import assert from "node:assert/strict";
import { test } from "node:test";

/**
 * 页面 sdk 收到调用失败：自己后台抛的错（50214），Error 的 message 就是后台那句话；
 * 别的错照旧是词条键。sdk 原样发给浏览器，这里用一个假的父页面把它装起来跑。
 */
type Listener = (e: { source: unknown; data: unknown }) => void;
const listeners: Listener[] = [];
const parent = {
  postMessage(m: unknown) {
    const r = m as {
      type: string;
      seq: number;
      method: string;
      params: unknown;
    };
    if (r.type !== "deskmate:call") return;
    const reply = (msg: Record<string, unknown>) =>
      queueMicrotask(() => {
        for (const fn of listeners)
          fn({
            source: parent,
            data: { type: "deskmate:result", seq: r.seq, ...msg },
          });
      });
    if (r.method === "context.get")
      return reply({
        ok: true,
        data: { id: "p", apiVersion: "2.3.0", settings: {} },
      });
    const method = (r.params as { method?: string } | null)?.method;
    if (method === "fail")
      return reply({
        ok: false,
        error: {
          code: 50214,
          msg: "err.plugin.callFailed",
          params: { detail: "名字不能空" },
        },
      });
    reply({
      ok: false,
      error: {
        code: 40302,
        msg: "err.plugin.permission",
        params: { name: "x" },
      },
    });
  },
};
Object.assign(globalThis, {
  parent,
  addEventListener: (_t: string, fn: Listener) => listeners.push(fn),
  location: { search: "" },
  document: { documentElement: { style: { setProperty() {} }, dataset: {} } },
});

test("后台抛的错：message 是后台那句话，code 和 params 都在；别的错还是词条键", async () => {
  const { connect, PluginApiError } = await import("./page-sdk.ts");
  const ctx = await connect();
  await assert.rejects(ctx.call("fail"), (e: unknown) => {
    assert.ok(e instanceof PluginApiError);
    assert.equal(e.message, "名字不能空");
    assert.equal(e.code, 50214);
    assert.equal(e.params.detail, "名字不能空");
    return true;
  });
  await assert.rejects(ctx.call("other"), (e: unknown) => {
    assert.ok(e instanceof PluginApiError);
    assert.equal(e.message, "err.plugin.permission");
    return true;
  });
});
