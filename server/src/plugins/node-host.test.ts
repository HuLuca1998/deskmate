import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { ApiError, ERRORS } from "../contract/api/errors.ts";
import { readPluginList } from "../contract/plugins/info.ts";
import { readProcesses } from "../contract/processes.ts";
import { testCore } from "../testing/core.ts";
import { callFailed } from "./node-host.ts";
import { RemoteError } from "./rpc.ts";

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

test("后台处理函数抛的错：页面拿到原因（50214 带 detail）；没有这个方法也一样；码和页面 sdk 抄的一致", async () => {
  const sdk = fs.readFileSync(
    path.join(import.meta.dirname, "page-sdk.ts"),
    "utf8",
  );
  assert.equal(
    Number(/const CALL_FAILED = (\d+);/.exec(sdk)?.[1]),
    ERRORS.pluginCallFailed.code,
    "page-sdk 抄的码和码表不一致",
  );
  const p = await withPlugin();
  try {
    await p.ready();
    const r = (await p.relay("call", { method: "fail", params: "x" })) as {
      code: number;
      params?: Record<string, unknown>;
    };
    assert.equal(r.code, ERRORS.pluginCallFailed.code);
    assert.equal(r.params?.detail, "名字不能空：x");
    const none = (await p.relay("call", { method: "nope" })) as {
      code: number;
      params?: Record<string, unknown>;
    };
    assert.equal(none.code, ERRORS.pluginCallFailed.code);
    assert.match(String(none.params?.detail), /no handler: nope/);
  } finally {
    await p.dispose();
  }
});

test("callFailed：只有对面回的错带原因（限长），超时、断开照旧抛出", () => {
  const long = "a".repeat(2000);
  assert.throws(
    () => callFailed(new RemoteError(-32000, long)),
    (e: unknown) =>
      e instanceof ApiError &&
      e.def === ERRORS.pluginCallFailed &&
      e.params.detail === "a".repeat(500),
  );
  const timeout = new Error("call timed out after 30000ms");
  assert.throws(
    () => callFailed(timeout),
    (e: unknown) => e === timeout,
  );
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

test("插件进程的环境带着自己的数据、缓存目录（和 ctx 同一处）和运行模式", async () => {
  const p = await withPlugin();
  try {
    await p.ready();
    const e = (await p.relay("call", { method: "env" })).data as Record<
      string,
      string
    >;
    assert.ok(e.dataDir, "ctx.dataDir 是空的");
    assert.equal(e.envData, e.dataDir);
    assert.equal(e.envCache, e.cacheDir);
    assert.notEqual(e.dataDir, e.cacheDir);
    assert.equal(e.mode, "test");
  } finally {
    await p.dispose();
  }
});

test("listProcesses：本体和插件后台都列出来，带进程号和这一刻的内存", async () => {
  const p = await withPlugin();
  try {
    const r = await p.ready();
    const res = await fetch(
      `${p.core.endpoint.base}/api/v1/app/listProcesses`,
      {
        headers: { Authorization: `Bearer ${p.core.endpoint.token}` },
      },
    );
    const list = readProcesses(((await res.json()) as { data: unknown }).data);
    const core = list.find((x) => x.kind === "core");
    assert.equal(core?.pid, process.pid);
    const plugin = list.find((x) => x.key === "plugin:bench");
    assert.equal(plugin?.pid, r.pid);
    assert.equal(plugin?.state, "running");
    assert.ok((plugin?.rssKb ?? 0) > 1000, `内存没量到：${plugin?.rssKb}`);
  } finally {
    await p.dispose();
  }
});

test("正在播放：后台 onChange 登记后宿主推给后台和这个插件的页面；登记前不推", async () => {
  const p = await withPlugin();
  try {
    await p.ready();
    const pushed: Record<string, unknown>[] = [];
    p.core.events.subscribe((e) => {
      if (e.type === "plugins.event") {
        const ev = e.payload as Record<string, unknown>;
        if (ev.type === "media") pushed.push(ev);
      }
    });
    const song = (title: string) => ({
      title,
      artist: "A",
      bundleIdentifier: "com.apple.Music",
      playing: true,
      durationMicros: 200_000_000,
      elapsedTimeMicros: 1_000_000,
      timestampEpochMicros: Date.now() * 1000,
      playbackRate: 1,
    });
    p.core.services.media.receive(song("before"));
    assert.equal(pushed.length, 0, "没人登记不推");
    const first = await p.relay("call", { method: "watchMedia" });
    assert.equal(first.code, 0);
    // 测试里没有 media-control：照 1.x 的约定 now() 抛「读不到」，推送照样来
    assert.deepEqual(first.data, { error: "media unavailable" });
    p.core.services.media.receive(song("after"));
    type Last = { nowPlaying?: { title?: string } } | null;
    const title = async () =>
      ((await p.relay("call", { method: "lastMedia" })).data as Last)
        ?.nowPlaying?.title;
    let got = await title();
    for (let i = 0; i < 50 && got !== "after"; i++) {
      await delay(20);
      got = await title();
    }
    assert.equal(got, "after", "后台没收到");
    assert.equal(pushed.at(-1)?.id, "bench");
    // 页面也能直接控制：参数不对回错
    assert.equal(
      (await p.relay("media.control", { action: "nope" })).code,
      ERRORS.invalid.code,
    );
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

test("页面往对话里加引用（chat.addRef，adr-033 §8）：认对话和路径，回认好的引用", async () => {
  const p = await withPlugin();
  const proj = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "addref-proj-")),
  );
  try {
    fs.mkdirSync(path.join(proj, "src"));
    fs.writeFileSync(path.join(proj, "src", "hello.ts"), "export {}\n");
    const added = await p.post("/api/v1/projects/addProject", { path: proj });
    const pid = (added.data as { project: { id: string } }).project.id;
    const made = await p.post("/api/v1/sessions/createSession", {
      projectId: pid,
      agent: "codex",
    });
    const session = (made.data as { id: string }).id;
    const add = (params: unknown) => p.relay("chat.addRef", params);

    const file = await add({ session, path: "src/hello.ts" });
    assert.equal(file.code, 0);
    assert.deepEqual(file.data, { session, path: "src/hello.ts" });
    // 项目里的绝对路径转成相对的；文件夹补 /
    assert.deepEqual(
      (await add({ session, path: path.join(proj, "src", "hello.ts") })).data,
      { session, path: "src/hello.ts" },
    );
    assert.deepEqual((await add({ session, path: "src" })).data, {
      session,
      path: "src/",
      dir: true,
    });
    // 没有的、跑出去的：路径不对
    for (const bad of ["src/none.ts", "../x", "/etc/hosts"]) {
      const r = await add({ session, path: bad });
      assert.equal(r.code, ERRORS.invalid.code, bad);
      assert.deepEqual((r as { params?: unknown }).params, { field: "path" });
    }
    // 不带对话、对话不在
    assert.equal((await add({ path: "src" })).code, ERRORS.invalid.code);
    assert.equal(
      (await add({ session: "nope", path: "src" })).code,
      ERRORS.chatSessionNotFound.code,
    );
  } finally {
    await p.dispose();
    fs.rmSync(proj, { recursive: true, force: true });
  }
});
