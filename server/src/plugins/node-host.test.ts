import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { readPluginList } from "../contract/plugins/info.ts";
import { testCore } from "../testing/core.ts";

/** 插件 2.0 整条线（adr-030 §4）：真 core、真子进程、经 HTTP 转来的页面调用 */

const FIXTURE = path.join(
  import.meta.dirname,
  "..",
  "testing",
  "fixture-plugin",
);

/** 「取仓库」= 把本地目录拷过去 */
const copyGit = {
  clone: async (source: string, _ref: string | undefined, dest: string) => {
    fs.cpSync(source, dest, { recursive: true });
    return "0".repeat(40);
  },
};

async function withPlugin(main?: string) {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-src-"));
  fs.cpSync(FIXTURE, src, { recursive: true });
  if (main) fs.writeFileSync(path.join(src, "main.js"), main);
  const core = await testCore({ git: copyGit });
  const staged = (await core.services.plugins.inspect(src, undefined)) as {
    token: string;
  };
  await core.services.plugins.install(staged.token);
  const post = async (route: string, body: unknown) => {
    const res = await fetch(`${core.endpoint.base}${route}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${core.endpoint.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    return (await res.json()) as { code: number; data: unknown };
  };
  const relay = (method: string, params: unknown, frame = "f1") =>
    post("/api/v1/plugins/relayPageCall", {
      id: "bench",
      method,
      params,
      frame,
    });
  /** 等后台起好：call 能回为止 */
  const ready = async () => {
    for (let i = 0; i < 100; i++) {
      const r = await relay("call", { method: "ping", params: 1 });
      if (r.code === 0) return r.data as { pid: number; pong: unknown };
      await delay(50);
    }
    throw new Error("plugin never answered");
  };
  return {
    core,
    relay,
    post,
    ready,
    async dispose() {
      await core.dispose();
      fs.rmSync(src, { recursive: true, force: true });
    },
  };
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test("页面经父页面调后台：call 进插件进程再回来；页面不能调只给后台的方法", async () => {
  const p = await withPlugin();
  try {
    const r = await p.ready();
    assert.equal(r.pong, 1);
    assert.ok(alive(r.pid) && r.pid !== process.pid, "跑在自己的进程里");
    // 只给后台的：页面调回「没有这个」
    const denied = await p.relay("projects.list", {});
    assert.notEqual(denied.code, 0);
    // 两边都能调的：数据读写走同一份
    assert.equal((await p.relay("data.write", { key: "k", value: 7 })).code, 0);
    assert.deepEqual((await p.relay("data.read", { key: "k" })).data, 7);
    // 退出时插件进程跟着收掉
    await p.core.shutdown(0);
    await delay(50);
    assert.ok(!alive(r.pid), "插件进程还在");
  } finally {
    await p.dispose();
  }
});

test("broadcast：页面发的给后台，后台再发的推给页面（plugins.event），发的那个页面带 from", async () => {
  const p = await withPlugin();
  try {
    await p.ready();
    const got: Record<string, unknown>[] = [];
    p.core.events.subscribe((e) => {
      if (e.type === "plugins.event") got.push(e.payload as never);
    });
    await p.relay("broadcast", { topic: "echo", data: { n: 1 } }, "page-a");
    for (let i = 0; i < 50 && !got.some((g) => g.topic === "echoed"); i++)
      await delay(20);
    const mine = got.find((g) => g.topic === "echo");
    assert.equal(mine?.from, "page-a");
    const echoed = got.find((g) => g.topic === "echoed");
    assert.deepEqual(echoed?.data, { n: 1 });
    assert.equal(echoed?.from, undefined, "后台发的不带页面");
  } finally {
    await p.dispose();
  }
});

test("页面报露没露着，后台的 onPresence 收到；页面关了数回去", async () => {
  const p = await withPlugin();
  try {
    await p.ready();
    await p.post("/api/v1/plugins/reportPresence", {
      id: "bench",
      frame: "f1",
      visible: true,
    });
    const ask = async () =>
      (await p.relay("call", { method: "presence" })).data as {
        open: number;
        visible: number;
      };
    for (let i = 0; i < 50 && (await ask()).visible !== 1; i++) await delay(20);
    assert.deepEqual(await ask(), { open: 1, visible: 1 });
    await p.post("/api/v1/plugins/reportPresence", {
      id: "bench",
      frame: "f1",
      visible: null,
    });
    for (let i = 0; i < 50 && (await ask()).open !== 0; i++) await delay(20);
    assert.deepEqual(await ask(), { open: 0, visible: 0 });
  } finally {
    await p.dispose();
  }
});

test("插件进程崩了：标成出错，按退避重启后又能回", async () => {
  const p = await withPlugin();
  try {
    const first = await p.ready();
    process.kill(first.pid, "SIGKILL");
    for (let i = 0; i < 100; i++) {
      const s = readPluginList(p.core.services.plugins.list())[0]?.status;
      if (s === "error") break;
      await delay(20);
    }
    assert.equal(
      readPluginList(p.core.services.plugins.list())[0]?.status,
      "error",
    );
    const second = await p.ready();
    assert.notEqual(second.pid, first.pid);
  } finally {
    await p.dispose();
  }
});

test("activate 抛错：插件标成出错，带着它的错误", async () => {
  const p = await withPlugin(
    'export function activate() { throw new Error("boom at start"); }\n',
  );
  try {
    for (let i = 0; i < 100; i++) {
      const s = readPluginList(p.core.services.plugins.list())[0];
      if (s?.status === "error") break;
      await delay(20);
    }
    const s = readPluginList(p.core.services.plugins.list())[0];
    assert.equal(s?.status, "error");
    assert.match(String(s?.error), /boom at start/);
  } finally {
    await p.dispose();
  }
});

test("页面文件和 sdk 不要令牌、可跨源；别的接口照样要令牌", async () => {
  const p = await withPlugin();
  try {
    const base = p.core.endpoint.base;
    const page = await fetch(`${base}/plugins/bench/ui/view.html`);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get("access-control-allow-origin"), "*");
    assert.match(await page.text(), /__deskmate\/sdk\.js/);
    const sdk = await fetch(`${base}/__deskmate/sdk.js`);
    assert.equal(sdk.status, 200);
    const js = await sdk.text();
    assert.match(js, /export async function connect/);
    assert.doesNotMatch(js, /: Promise</, "类型去掉了");
    assert.equal((await fetch(`${base}/plugins/nope/x.html`)).status, 404);
    assert.equal(
      (await fetch(`${base}/api/v1/plugins/listPlugins`)).status,
      401,
    );
  } finally {
    await p.dispose();
  }
});
