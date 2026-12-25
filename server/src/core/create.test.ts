import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { runCommand } from "../env/jobs.ts";
import { JsonFile } from "../store/json-file.ts";
import { testCore } from "../testing/core.ts";

/** 一份装配（adr-030 §3）：纯 Node 里起得来，接口、网关、runtime.json、退出都对 */

test("纯 Node 里起整套：接口要令牌，网关挂在监听的端口上，runtime.json 写了，退出删掉", async () => {
  const core = await testCore();
  const { services, endpoint, home } = core;
  assert.ok(home);
  assert.match(endpoint.base, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(services.mcpEndpoints.base(), `${endpoint.base}/mcp/`);
  // 对话是完整的那一套：派遣、网关上的工具都接好了
  assert.ok(services.chat.dispatch);
  assert.equal(typeof services.mcp.kernel?.list, "function");
  assert.deepEqual(services.mcp.kernel?.list("no-such-mount"), []);
  const agents = await services.chat.sessions.listAgents();
  assert.deepEqual(agents.map((a) => a.id).sort(), ["agy", "codex"]);
  // 鉴权：没令牌 401，有令牌拿得到 app 信息
  const bare = await fetch(`${endpoint.base}/api/v1/app/getInfo`);
  assert.equal(bare.status, 401);
  const ok = await fetch(`${endpoint.base}/api/v1/app/getInfo`, {
    headers: { Authorization: `Bearer ${endpoint.token}` },
  });
  assert.equal(ok.status, 200);
  assert.ok(fs.existsSync(home.runtimeFile));
  await core.shutdown(0);
  assert.ok(!fs.existsSync(home.runtimeFile));
  await core.dispose();
});

test("没有桌面：灵动岛不显示，固定小窗、拖组件的接口照常回", async () => {
  const core = await testCore();
  assert.equal(core.services.island.isVisible(), false);
  core.services.pins.pin("chat");
  assert.deepEqual(core.services.pins.list().panels, ["chat"]);
  await core.dispose();
});

test("测试态：装依赖的命令不跑（brew、npm 会改主人的系统）", async () => {
  const core = await testCore();
  const logs: string[] = [];
  const ctx = {
    log: (l: string) => logs.push(l),
    signal: new AbortController().signal,
  };
  await assert.rejects(
    runCommand("/usr/bin/true", [], { env: {}, ctx }),
    /test mode/,
  );
  assert.match(logs.join(""), /not running \/usr\/bin\/true/);
  await core.dispose();
});

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test("退出时经看护器起的子进程整组收掉（连它的孙进程）", async () => {
  const core = await testCore();
  // 子进程再起一个孙进程：只杀子进程的话孙进程会留下来
  const child = core.supervisor.spawn({
    key: "test:sleeper",
    kind: "plugin",
    command: process.execPath,
    args: [
      "-e",
      `const c=require("node:child_process").spawn(process.execPath,["-e","setInterval(()=>{},1e3)"],{stdio:"ignore"});process.stdout.write(String(c.pid)+"\\n");setInterval(()=>{},1e3)`,
    ],
    env: { PATH: process.env.PATH ?? "" },
  });
  const grandchild = await new Promise<number>((resolve) =>
    child.proc.stdout?.once("data", (b: Buffer) => resolve(Number(String(b)))),
  );
  const pid = child.proc.pid ?? 0;
  assert.ok(alive(pid) && alive(grandchild));
  await core.shutdown(0);
  assert.ok(!alive(pid), "子进程还在");
  assert.ok(!alive(grandchild), "孙进程还在");
  await core.dispose();
});

test("退出时某一步抛错（比如盘满写不进）：后面的照收，最后一定退得出去", async (t) => {
  let exited: number | undefined;
  const logs: string[] = [];
  const core = await testCore({
    exit: (code) => {
      exited = code;
    },
    log: (line) => logs.push(line),
  });
  assert.ok(core.home);
  const flush = t.mock.method(JsonFile, "flushAll", () => {
    throw new Error("ENOSPC");
  });
  await core.shutdown(3);
  flush.mock.restore();
  assert.equal(exited, 3);
  assert.ok(!fs.existsSync(core.home.runtimeFile));
  assert.ok(logs.some((l) => l.includes("[shutdown]") && l.includes("ENOSPC")));
  await core.dispose();
});
