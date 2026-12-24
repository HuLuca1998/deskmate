import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { withPlugin } from "./node-host-harness.test.ts";

/** 让插件进程退的几种时候，手上的命令都要先做完（docs/rules/16-plugins.md §2.1） */

test("旧进程正在收尾时又来一条调用：等它退了再起新的，不把它当场顶掉；跑到一半的命令照样回", async () => {
  const p = await withPlugin({ warmMs: 0 });
  try {
    await p.ping();
    const pending = p.call("slowSave");
    await delay(100);
    // 清缓存让进程退；紧跟着又来一条调用（页面轮询、agent 再调一次都会这样）
    assert.equal((await p.relay("cache.clear", {})).code, 0);
    const again = p.call("ping", 1);
    const r = await pending;
    assert.equal(r.code, 0, JSON.stringify(r));
    assert.equal(r.data, "saved");
    assert.equal((await again).code, 0, "后来的那条在新进程里照常回");
    assert.deepEqual((await p.relay("data.read", { key: "done" })).data, 1);
  } finally {
    await p.dispose();
  }
});

test("命令自己清了缓存再接着干（先清再重建）：等它跑完才让进程退，不在 2 秒后把它杀掉", async () => {
  const p = await withPlugin({ warmMs: 0 });
  try {
    const r = await p.call("clearThenWork");
    assert.equal(r.code, 0, JSON.stringify(r));
    assert.equal(r.data, "rebuilt");
  } finally {
    await p.dispose();
  }
});
