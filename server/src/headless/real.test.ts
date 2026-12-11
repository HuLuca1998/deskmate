import assert from "node:assert/strict";
import { test } from "node:test";
import { EventHub } from "../http/events-hub.ts";
import { memoryServices } from "./services.ts";

/** 无头服务的真 agent 模式（DESKMATE_AGENTS=real）：装配和客户端同一份，这里只查接线，不起 agent */

test("真 agent 模式：对话是完整的那一套（有派遣），网关认得它的工具，挂载地址用监听的端口", async () => {
  let port = 0;
  const services = memoryServices(new EventHub(), {
    real: { port: () => port, idle: true },
  });
  port = 43210;
  assert.ok(services.chat.dispatch);
  assert.equal(services.mcpEndpoints.base(), "http://127.0.0.1:43210/mcp/");
  // 挂载属于哪个对话、派子 agent 和目标的工具：都接到网关上了
  assert.equal(typeof services.mcp.kernel?.list, "function");
  assert.equal(typeof services.mcp.origin, "function");
  assert.deepEqual(services.mcp.kernel?.list("no-such-mount"), []);
  // 认不认得装着的 agent 看的是这台机器的 PATH：找不到的命令算没装，不会报错
  const agents = await services.chat.sessions.listAgents();
  assert.deepEqual(agents.map((a) => a.id).sort(), ["agy", "codex"]);
  for (const a of agents) assert.equal(typeof a.installed, "boolean");
  // 环境、Codex 设置也是真的那一份：不是指向不存在目录的空实现
  assert.notEqual(services.codex, undefined);
  assert.equal(typeof services.environment.resolve, "function");
  services.environment.stop();
  services.chat.sessions.shutdown();
});

test("不开真 agent 模式：还是只放内存的那一套，网关没接对话的工具", () => {
  const services = memoryServices(new EventHub());
  assert.equal(services.mcpEndpoints.base(), "http://127.0.0.1:0/mcp/");
  assert.equal(services.mcp.kernel, undefined);
  services.chat.sessions.shutdown();
});
