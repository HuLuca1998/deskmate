import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { runCommand } from "../env/jobs.ts";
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
