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

/** 插件接口 3.0 整条线（adr-034）：真 core、真子进程、经 HTTP 转来的页面调用 */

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

async function withPlugin(opts: { main?: string; warmMs?: number } = {}) {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-src-"));
  fs.cpSync(FIXTURE, src, { recursive: true });
  if (opts.main) fs.writeFileSync(path.join(src, "main.js"), opts.main);
  const core = await testCore({
    git: copyGit,
    ...(opts.warmMs !== undefined ? { pluginWarmMs: opts.warmMs } : {}),
  });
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
    return (await res.json()) as {
      code: number;
      data: unknown;
      params?: Record<string, unknown>;
    };
  };
  const relay = (method: string, params: unknown, frame = "f1") =>
    post("/api/v1/plugins/relayPageCall", {
      id: "bench",
      method,
      params,
      frame,
    });
  const call = (method: string, params?: unknown) =>
    relay("call", { method, params: params ?? null });
  const ping = async () => {
    const r = await call("ping", 1);
    assert.equal(r.code, 0, JSON.stringify(r));
    return r.data as { pid: number; pong: unknown };
  };
  return {
    core,
    relay,
    call,
    post,
    ping,
    running: () => core.services.pluginHost.isRunning("bench"),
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

const until = async (ok: () => boolean, ms = 3000) => {
  for (let t = 0; t < ms && !ok(); t += 20) await delay(20);
  return ok();
};

test("插件开着也没有进程；页面调命令时才起，闲过保温时间就退，下次再起新的", async () => {
  const p = await withPlugin({ warmMs: 200 });
  try {
    assert.equal(p.running(), false, "装好开着，但没人调：不该有进程");
    const first = await p.ping();
    assert.equal(first.pong, 1);
    assert.ok(
      alive(first.pid) && first.pid !== process.pid,
      "跑在自己的进程里",
    );
    // 保温期内紧跟着的调用用同一个进程
    assert.equal((await p.ping()).pid, first.pid);
    assert.ok(await until(() => !alive(first.pid)), "闲过保温时间进程没退");
    assert.equal(p.running(), false);
    const second = await p.ping();
    assert.notEqual(second.pid, first.pid, "下次调用起的是新进程");
    // 只给命令的：页面调回「没有这个」
    assert.notEqual((await p.relay("projects.list", {})).code, 0);
    // 两边都能调的：数据读写走同一份
    assert.equal((await p.relay("data.write", { key: "k", value: 7 })).code, 0);
    assert.deepEqual((await p.relay("data.read", { key: "k" })).data, 7);
    // 退出时插件进程跟着收掉
    const third = await p.ping();
    await p.core.shutdown(0);
    assert.ok(await until(() => !alive(third.pid)), "插件进程还在");
  } finally {
    await p.dispose();
  }
});

test("命令抛的错：页面拿到原因（50214 带 detail）；没有这个命令也一样；码和页面 sdk 抄的一致", async () => {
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
    const r = await p.call("fail", "x");
    assert.equal(r.code, ERRORS.pluginCallFailed.code);
    assert.equal(r.params?.detail, "名字不能空：x");
    const none = await p.call("nope");
    assert.equal(none.code, ERRORS.pluginCallFailed.code);
    assert.match(String(none.params?.detail), /no command: nope/);
    // 抛错的进程照样能接着用
    assert.equal((await p.ping()).pong, 1);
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

test("命令超时（清单 commands.slow.timeout = 1 秒）：页面拿到错误，命令收到 signal 停下，进程接着用", async () => {
  const p = await withPlugin();
  try {
    const t0 = Date.now();
    const r = await p.call("slow", 10_000);
    assert.notEqual(r.code, 0);
    const took = Date.now() - t0;
    assert.ok(took >= 900 && took < 5000, `等了 ${took}ms`);
    assert.equal((await p.call("slow", 10)).data, "done");
  } finally {
    await p.dispose();
  }
});

test("进程崩了：在跑的调用回错误，插件不标出错，下一次调用起新进程", async () => {
  const p = await withPlugin();
  try {
    const { pid } = await p.ping();
    const pending = p.call("slow", 800);
    await delay(100);
    process.kill(pid, "SIGKILL");
    assert.notEqual((await pending).code, 0);
    const again = await p.ping();
    assert.notEqual(again.pid, pid);
    const list = readPluginList(p.core.services.plugins.list());
    assert.equal(
      list.find((x) => x.manifest.id === "bench")?.status,
      "running",
    );
  } finally {
    await p.dispose();
  }
});

test("推给页面：页面 broadcast 带 from，命令 ctx.emit 不带", async () => {
  const p = await withPlugin();
  try {
    const got: Record<string, unknown>[] = [];
    p.core.events.subscribe((e) => {
      if (e.type === "plugins.event") got.push(e.payload as never);
    });
    const presence = (visible: boolean | null) =>
      p.post("/api/v1/plugins/reportPresence", {
        id: "bench",
        frame: "page-a",
        visible,
      });
    // 没有页面开着：命令 emit 不推
    assert.equal((await p.call("emit", { n: 0 })).code, 0);
    assert.equal(
      got.filter((g) => g.topic === "echoed").length,
      0,
      "没有页面开着也推了",
    );
    assert.equal((await presence(true)).code, 0);
    await p.relay("broadcast", { topic: "echo", data: { n: 1 } }, "page-a");
    assert.equal((await p.call("emit", { n: 2 })).code, 0);
    assert.ok(await until(() => got.some((g) => g.topic === "echoed")));
    assert.equal(got.find((g) => g.topic === "echo")?.from, "page-a");
    const echoed = got.find((g) => g.topic === "echoed");
    assert.deepEqual(echoed?.data, { n: 2 });
    assert.equal(echoed?.from, undefined, "命令发的不带页面");
    // 页面藏着（开着没露）也照推：回来时页面要是新的
    assert.equal((await presence(false)).code, 0);
    assert.equal((await p.call("emit", { n: 3 })).code, 0);
    assert.ok(
      await until(() => got.some((g) => (g.data as { n?: number })?.n === 3)),
    );
  } finally {
    await p.dispose();
  }
});

test("插件进程的环境带着自己的数据、缓存目录（和 ctx 同一处）和运行模式", async () => {
  const p = await withPlugin();
  try {
    const e = (await p.call("env")).data as Record<string, string>;
    assert.ok(e.dataDir, "ctx.dataDir 是空的");
    assert.equal(e.envData, e.dataDir);
    assert.equal(e.envCache, e.cacheDir);
    assert.notEqual(e.dataDir, e.cacheDir);
    assert.equal(e.mode, "test");
  } finally {
    await p.dispose();
  }
});

test("listProcesses：本体和正在跑的插件进程都列出来，带进程号和这一刻的内存", async () => {
  const p = await withPlugin();
  try {
    const r = await p.ping();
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

test("给 agent 的工具写在清单里：插件开着就登记，被调时才起进程跑命令，带着调用方", async () => {
  const p = await withPlugin({ warmMs: 100 });
  try {
    const hub = p.core.services.mcp.hub;
    assert.deepEqual(
      hub.list("bench")?.map((t) => t.name),
      ["bench_whoami"],
    );
    assert.equal(p.running(), false, "登记工具不起进程");
    const r = await hub.call(
      "bench",
      "bench_whoami",
      { q: 1 },
      { session: "s1", project: "p1", agent: "codex", audience: "owner" },
    );
    assert.ok(!r.isError, JSON.stringify(r));
    const out = r.structuredContent as {
      args: unknown;
      origin: Record<string, unknown>;
    };
    assert.deepEqual(out.args, { q: 1 });
    assert.equal(out.origin.session, "s1");
    assert.equal(out.origin.agent, "codex");
    // 开场带入：请求就是来处，命令在 ctx.origin 里拿到
    const ctxr = await hub.context(
      "bench",
      { session: "s9", project: "p1", agent: "codex", audience: "owner" },
      5000,
    );
    assert.deepEqual(ctxr.content, [{ type: "text", text: "session=s9" }]);
    // 关掉插件：工具撤回
    await p.core.services.plugins.setEnabled("bench", false);
    assert.equal(hub.list("bench"), undefined);
  } finally {
    await p.dispose();
  }
});

test("按对话的页面状态：页面 session.set，命令按调用方的对话读；值 null 是删", async () => {
  const p = await withPlugin();
  try {
    const set = await p.relay("session.set", {
      session: "s1",
      key: "view",
      value: { file: "a.ts" },
    });
    assert.equal(set.code, 0, JSON.stringify(set));
    assert.deepEqual((await p.call("view", { session: "s1" })).data, {
      file: "a.ts",
    });
    assert.equal((await p.call("view", { session: "s2" })).data, null);
    await p.relay("session.set", { session: "s1", key: "view", value: null });
    assert.equal((await p.call("view", { session: "s1" })).data, null);
    // 太大的不收
    const big = await p.relay("session.set", {
      session: "s1",
      key: "view",
      value: "x".repeat(70_000),
    });
    assert.equal(big.code, ERRORS.invalid.code);
  } finally {
    await p.dispose();
  }
});

test("项目资源：命令 ctx.resources.provide 报的清单宿主存着，插件进程退了也在", async () => {
  const p = await withPlugin({ warmMs: 50 });
  try {
    assert.equal((await p.call("resources")).code, 0);
    assert.ok(await until(() => !p.running()));
    const proj = fs.mkdtempSync(path.join(os.tmpdir(), "res-proj-"));
    try {
      const added = await p.post("/api/v1/projects/addProject", { path: proj });
      const pid = (added.data as { project: { id: string } }).project.id;
      const res = await fetch(
        `${p.core.endpoint.base}/api/v1/resources/listResources?project=${pid}`,
        { headers: { Authorization: `Bearer ${p.core.endpoint.token}` } },
      );
      const body = JSON.stringify(await res.json());
      assert.match(body, /staging-web/);
      assert.match(body, /orders-db/);
    } finally {
      fs.rmSync(proj, { recursive: true, force: true });
    }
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

test("让进程退时它手上的命令先做完：跑到一半清缓存（宿主让进程退），写盘照样落地、调用照样回", async () => {
  const p = await withPlugin({ warmMs: 0 });
  try {
    const pid = (await p.ping()).pid;
    const pending = p.call("slowSave");
    await delay(100);
    assert.equal((await p.relay("cache.clear", {})).code, 0);
    const r = await pending;
    assert.equal(r.code, 0, JSON.stringify(r));
    assert.equal(r.data, "saved");
    assert.deepEqual((await p.relay("data.read", { key: "done" })).data, 1);
    assert.ok(await until(() => !alive(pid)), "做完了也该退");
  } finally {
    await p.dispose();
  }
});

test("页面按路径订文件变化（3.1）：宿主替它听，变了只推给它；页面关了就停；路径不对不收", async () => {
  const p = await withPlugin();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "watch-"));
  try {
    const got: Record<string, unknown>[] = [];
    p.core.events.subscribe((e) => {
      if (e.type === "plugins.event") got.push(e.payload as never);
    });
    assert.notEqual(
      (await p.relay("fs.watch", { paths: ["relative/x"] }, "f1")).code,
      0,
    );
    const r = await p.relay(
      "fs.watch",
      { paths: [dir, path.join(dir, "missing")] },
      "f1",
    );
    assert.deepEqual(r.data, { watching: 1 }, "不存在的那处听不上");
    assert.equal(p.running(), false, "听文件不用起插件进程");
    fs.writeFileSync(path.join(dir, "a.txt"), "1");
    assert.ok(await until(() => got.some((g) => g.topic === "deskmate.fs")));
    const ev = got.find((g) => g.topic === "deskmate.fs");
    assert.equal(ev?.to, "f1", "只推给订的那个页面");
    assert.ok(
      (ev?.data as { paths?: string[] } | undefined)?.paths?.some((x) =>
        x.endsWith("a.txt"),
      ),
    );
    // 页面关了：不再推
    await p.post("/api/v1/plugins/reportPresence", {
      id: "bench",
      frame: "f1",
      visible: true,
    });
    await p.post("/api/v1/plugins/reportPresence", {
      id: "bench",
      frame: "f1",
      visible: null,
    });
    const before = got.length;
    fs.writeFileSync(path.join(dir, "b.txt"), "2");
    await delay(400);
    assert.equal(
      got.filter((g) => g.topic === "deskmate.fs").length,
      got.slice(0, before).filter((g) => g.topic === "deskmate.fs").length,
    );
  } finally {
    await p.dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("没人看着的定时任务跑完不保温，马上退；页面调过的照样保温", async () => {
  const p = await withPlugin({ warmMs: 5_000 });
  try {
    const host = p.core.services.pluginHost;
    await host.run("bench", "ping", 1, { kind: "trigger", background: true });
    assert.ok(await until(() => !p.running(), 2500), "后台定时任务跑完就退");
    await p.ping();
    await host.run("bench", "ping", 2, { kind: "trigger", background: true });
    await delay(300);
    assert.equal(
      p.running(),
      true,
      "页面刚调过：还在保温期里，后台任务不缩短它",
    );
  } finally {
    await p.dispose();
  }
});
