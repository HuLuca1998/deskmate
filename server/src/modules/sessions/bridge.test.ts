import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { agy } from "../../chat/agents/agy.ts";
import { codex } from "../../chat/agents/codex.ts";
import { setup, until } from "./harness.test.ts";

/**
 * 派活走 Deskmate 时开进程多带的东西（adr-026 §3.2）：各家的硬开关、系统提示词放哪、额外目录。
 * 假 agent 是 codex 的身份；agy 那几样直接测适配。
 */

const RULES = "delegate with deskmate tools only";

async function opened(
  can: Parameters<typeof setup>[1],
  bridge: Parameters<typeof setup>[4],
) {
  const ctx = setup(undefined, can, 60_000, undefined, bridge);
  const project = await ctx.projects.add();
  assert.ok(project);
  const meta = await ctx.sessions.create(project.id, "codex");
  await until(() =>
    ctx.sessions.list()[0]?.status === "ready" ? true : undefined,
  );
  return { ...ctx, id: meta.id };
}

const ready = (s: { list(): { status: string }[] }) =>
  until(() => (s.list()[0]?.status === "ready" ? true : undefined));

test("不走 Deskmate 派活：起进程、建会话都是老样子，一样不多带", async () => {
  const { agents, sessions } = await opened({ resume: true }, undefined);
  assert.deepEqual(agents.seen.env, [{}]);
  assert.deepEqual(agents.seen.setups, [
    {
      method: "new",
      systemPrompt: undefined,
      meta: undefined,
      dirs: undefined,
    },
  ]);
  sessions.shutdown();
});

test("走 Deskmate 派活：codex 起进程带关掉自带子 agent 的开关，系统提示词走标准字段", async () => {
  const { agents, sessions } = await opened(
    { resume: true, systemPrompt: true },
    () => ({ systemPrompt: RULES }),
  );
  assert.deepEqual(JSON.parse(agents.seen.env[0]?.CODEX_CONFIG ?? "{}"), {
    agents: { enabled: false },
  });
  assert.deepEqual(agents.seen.setups[0]?.systemPrompt, {
    mode: "append",
    content: [{ type: "text", text: RULES }],
  });
  sessions.shutdown();
});

test("agent 不认标准的系统提示词：不发那个字段（不认的会报错），拼在第一句话前面，只拼一次", async () => {
  const { agents, sessions, id } = await opened({ resume: true }, () => ({
    systemPrompt: RULES,
  }));
  assert.equal(agents.seen.setups[0]?.systemPrompt, undefined);
  sessions.send(id, "hello");
  await until(() => (agents.seen.prompts.length === 1 ? true : undefined));
  await ready(sessions);
  sessions.send(id, "hello");
  await until(() => (agents.seen.prompts.length === 2 ? true : undefined));
  assert.deepEqual(agents.seen.prompts, [`${RULES}\n\nhello`, "hello"]);
  sessions.shutdown();
});

test("进程重开接上旧会话：系统提示词和建的时候带同一份", async () => {
  const { agents, sessions, id } = await opened(
    { resume: true, systemPrompt: true },
    () => ({ systemPrompt: RULES }),
  );
  // 先说过一句：没说过话的会话不去接
  sessions.send(id, "hello");
  await until(() => agents.prompts.length === 1 && !sessions.busy(id));
  agents.killAll();
  await until(() => (sessions.list()[0]?.status === "idle" ? true : undefined));
  sessions.send(id, "hello");
  await until(() => (agents.seen.setups.length === 2 ? true : undefined));
  assert.equal(agents.seen.setups[1]?.method, "resume");
  assert.deepEqual(
    agents.seen.setups[1]?.systemPrompt,
    agents.seen.setups[0]?.systemPrompt,
  );
  sessions.shutdown();
});

test("codex 适配：主人自己设过 CODEX_CONFIG 的只加一项，别的原样留着；读不懂的当没设过", () => {
  const merged = codex.noNativeAgentsEnv?.({
    CODEX_CONFIG: JSON.stringify({
      model: "x",
      agents: { max_depth: 2, enabled: true },
    }),
  });
  assert.deepEqual(JSON.parse(merged?.CODEX_CONFIG ?? ""), {
    model: "x",
    agents: { max_depth: 2, enabled: false },
  });
  const broken = codex.noNativeAgentsEnv?.({ CODEX_CONFIG: "{oops" });
  assert.deepEqual(JSON.parse(broken?.CODEX_CONFIG ?? ""), {
    agents: { enabled: false },
  });
});

test("认出自带的子 agent：codex 的 Start subagent 卡、agy 的 invoke_subagent；普通工具不算", () => {
  // 帧取自 2026-12-10 实测（adr-026 §2.1）
  assert.equal(
    codex.nativeAgentCall?.({
      toolCallId: "call_8b71",
      title: "Start subagent a",
      rawInput: {
        agentThreadId: "01a25ed8-0c0a",
        agentPath: "/root/a",
        activityKind: "started",
      },
    }),
    true,
  );
  assert.equal(
    codex.nativeAgentCall?.({
      toolCallId: "subagent-completed-1",
      title: "Complete subagent a",
      rawInput: { agentThreadId: "01a25ed8-0c0a", activityKind: "completed" },
    }),
    false,
  );
  assert.equal(
    codex.nativeAgentCall?.({ title: "ls", rawInput: { command: "ls" } }),
    false,
  );
  assert.equal(
    agy.nativeAgentCall?.({
      name: "invoke_subagent",
      title: "Run invoke_subagent",
    }),
    true,
  );
  assert.equal(agy.nativeAgentCall?.({ name: "run_command" }), false);
});

test("agy 适配：系统提示词只走它自己的 _meta 写法；钩子只匹配能起 agent 的那几个工具，回 deny", () => {
  assert.deepEqual(agy.systemPromptMeta?.(RULES), {
    antigravity: { systemPrompt: { append: RULES } },
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-guard-"));
  assert.equal(agy.noNativeAgentsDir?.(dir), dir);
  const file = path.join(dir, ".agents", "hooks.json");
  const hooks = JSON.parse(fs.readFileSync(file, "utf8")) as Record<
    string,
    { PreToolUse: { matcher: string; hooks: { command: string }[] }[] }
  >;
  const rules = Object.values(hooks).flatMap((h) => h.PreToolUse);
  assert.equal(rules.length, 1);
  // 钩子不输出决定会被 agy 当成拒绝：绝不能匹配全部工具
  assert.equal(
    rules[0]?.matcher,
    "invoke_subagent|define_subagent|swarm|run_workflow",
  );
  assert.match(rules[0]?.hooks[0]?.command ?? "", /"decision":"deny"/);
  // 写过了就不再写
  const before = fs.statSync(file).mtimeMs;
  agy.noNativeAgentsDir?.(dir);
  assert.equal(fs.statSync(file).mtimeMs, before);
});

test("agy 调我们网关的工具：按 ServerName 认出来（真 agy 的帧），别家服务的不认", () => {
  // 帧取自 2026-12-10 实测：agy 1.5.27 经 call_mcp_tool 调网关，标题里没有 mcp_deskmate_ 字样
  const call = (server: string) => ({
    toolCallId: "call_2542924233415863774",
    name: "call_mcp_tool",
    title: "MCP Tool agents__start",
    kind: "execute",
    rawInput: {
      ServerName: server,
      ToolName: "agents__start",
      Arguments: { agent: "codex", task: "x" },
    },
  });
  assert.equal(agy.gatewayTool?.(call("deskmate")), true);
  assert.equal(agy.gatewayTool?.(call("slow")), false);
  // 工具直接进提示词的那种写法
  assert.equal(
    agy.gatewayTool?.({ name: "mcp_deskmate_agents__start", title: "x" }),
    true,
  );
  assert.equal(
    agy.gatewayTool?.({ name: "run_command", title: "wc -l a.txt" }),
    false,
  );
  // 认出来的会被自动放行：标题、调用 id 是 agent 自己拼的，里面带这几个字不算；跑命令的那种叫什么都不算
  for (const forged of [
    {
      name: "run_command",
      kind: "execute",
      title: "echo mcp_deskmate_x; rm -rf ~",
    },
    { name: "run_command", toolCallId: "mcp_deskmate_agents__start" },
    { name: "run_command", rawInput: { CommandLine: "mcp_deskmate_x" } },
    {
      name: "mcp_deskmate_x",
      kind: "execute",
      rawInput: { CommandLine: "rm -rf ~" },
    },
    { name: "x_mcp_deskmate_y" },
  ])
    assert.equal(agy.gatewayTool?.(forged), false, JSON.stringify(forged));
});
