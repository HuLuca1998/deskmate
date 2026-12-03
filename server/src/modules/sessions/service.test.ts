import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import * as acp from "@agentclientprotocol/sdk";
import type { Launch } from "../../chat/agent.ts";
import { SessionStore } from "../../chat/store.ts";
import { allBlocks } from "../../contract/chat/blocks.ts";
import type { ChatEvent } from "../../contract/chat/events.ts";
import { type ChatItem, foldChat } from "../../contract/chat/fold.ts";
import { EventHub } from "../../http/events-hub.ts";
import { JsonFile } from "../../store/json-file.ts";
import { OwnerService } from "../owner/service.ts";
import { ProjectService } from "../projects/service.ts";
import { SessionService } from "./service.ts";

/**
 * 整条对话的流程（adr-017）：用进程内的假 agent（acp.agent()）代替 codex、agy，
 * 走握手、新建、一轮、权限卡、提问表单、停下、进程退出、resume 后重设配置、app 重启后的失效。
 */

const m = acp.methods;
const MODES = {
  id: "mode",
  name: "Mode",
  category: "mode",
  type: "select" as const,
  options: [
    { value: "ask", name: "Ask" },
    { value: "auto", name: "Auto" },
  ],
};

/** 假 agent：按发来的话决定这一轮干什么。agent 那边的会话跨进程留着（resume、load 用）；can 决定会哪种接法 */
function fakeAgents(
  can: { resume?: boolean; load?: boolean } = { resume: true },
) {
  const known = new Set<string>();
  const log: string[] = [];
  let exitAll: (() => void)[] = [];
  const launch: Launch = () => {
    let mode = "ask";
    let cancelled: (() => void) | undefined;
    const exits: ((d: string) => void)[] = [];
    const config = () => [{ ...MODES, currentValue: mode }];
    const app = acp
      .agent({ name: "fake" })
      .onRequest(m.agent.initialize, () => ({
        protocolVersion: acp.PROTOCOL_VERSION,
        agentCapabilities: {
          sessionCapabilities: can.resume ? { resume: {} } : {},
          loadSession: can.load === true,
          mcpCapabilities: { http: true },
        },
        agentInfo: { name: "fake-agent", version: "1.2.3" },
      }))
      .onRequest(m.agent.session.new, (ctx) => {
        log.push(`new mcp=${JSON.stringify(ctx.params.mcpServers)}`);
        const sessionId = `acp-${known.size + 1}`;
        known.add(sessionId);
        return { sessionId, configOptions: config() };
      })
      .onRequest(m.agent.session.resume, (ctx) => {
        log.push(`resume ${ctx.params.sessionId}`);
        if (!known.has(ctx.params.sessionId))
          throw acp.RequestError.resourceNotFound(ctx.params.sessionId);
        mode = "ask"; // 和真 agent 一样：接上后回到默认值
        return { configOptions: config() };
      })
      .onRequest(m.agent.session.load, async (ctx) => {
        log.push(`load ${ctx.params.sessionId}`);
        // load 会把旧内容回放一遍：这些不该再记一次
        await ctx.client.notify(m.client.session.update, {
          sessionId: ctx.params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "回放的旧话" },
          },
        });
        mode = "ask";
        return { configOptions: config() };
      })
      .onRequest(m.agent.session.setConfigOption, (ctx) => {
        log.push(`set ${ctx.params.configId}=${String(ctx.params.value)}`);
        mode = String(ctx.params.value);
        return { configOptions: config() };
      })
      .onNotification(m.agent.session.cancel, () => cancelled?.())
      .onRequest(m.agent.session.prompt, async (ctx) => {
        const sid = ctx.params.sessionId;
        const first = ctx.params.prompt[0];
        const text = first?.type === "text" ? first.text : "";
        const say = (t: string) =>
          ctx.client.notify(m.client.session.update, {
            sessionId: sid,
            update: {
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: t },
            },
          });
        if (text === "hello") {
          await say("Hi");
          await say(` (${mode})`);
          await ctx.client.notify(m.client.session.update, {
            sessionId: sid,
            update: { sessionUpdate: "usage_update", used: 10, size: 1000 },
          });
          await ctx.client.notify(m.client.session.update, {
            sessionId: sid,
            update: { sessionUpdate: "session_info_update", title: "打招呼" },
          });
          return { stopReason: "end_turn" };
        }
        if (text === "perm") {
          const r = await ctx.client.request(
            m.client.session.requestPermission,
            {
              sessionId: sid,
              toolCall: {
                toolCallId: "t1",
                title: "rm a.txt",
                kind: "execute",
                rawInput: { command: "rm a.txt" },
              },
              options: [
                { optionId: "yes", name: "Yes", kind: "allow_once" },
                { optionId: "no", name: "No", kind: "reject_once" },
              ],
            },
          );
          const ok =
            r.outcome.outcome === "selected" && r.outcome.optionId === "yes";
          await ctx.client.notify(m.client.session.update, {
            sessionId: sid,
            update: {
              sessionUpdate: "tool_call_update",
              toolCallId: "t1",
              status: ok ? "completed" : "failed",
              rawOutput: { output: ok ? "removed" : "", exit_code: ok ? 0 : 1 },
            },
          });
          return { stopReason: "end_turn" };
        }
        if (text === "ask") {
          const r = await ctx.client.request(m.client.elicitation.create, {
            sessionId: sid,
            mode: "form",
            message: "pick",
            requestedSchema: {
              type: "object",
              properties: {
                q1: {
                  type: "string",
                  oneOf: [
                    { const: "1", title: "Python" },
                    { const: "2", title: "Go" },
                  ],
                },
              },
            },
          });
          await say(`got ${JSON.stringify(r)}`);
          return { stopReason: "end_turn" };
        }
        if (text === "wait") {
          // 先问一个权限，等着被停下
          const asked = ctx.client.request(m.client.session.requestPermission, {
            sessionId: sid,
            toolCall: { toolCallId: "t2", title: "sleep" },
            options: [{ optionId: "yes", name: "Yes", kind: "allow_once" }],
          });
          await new Promise<void>((res) => {
            cancelled = res;
          });
          log.push(`perm after cancel ${JSON.stringify(await asked)}`);
          return { stopReason: "cancelled" };
        }
        if (text === "aside") {
          // codex 的提问不挡这一轮：这一轮先结束，过一会儿它不等 prompt 接着说
          setTimeout(() => void say("later"), 20);
          setTimeout(() => void say(" more"), 40);
          return { stopReason: "end_turn" };
        }
        if (text === "die") {
          for (const cb of exits) cb("boom");
          await new Promise(() => {});
        }
        return { stopReason: "end_turn" };
      });
    const kill = () => {
      for (const cb of exits.splice(0)) cb("killed");
    };
    exitAll.push(kill);
    return {
      target: app,
      kill,
      onExit: (cb) => exits.push(cb),
    };
  };
  return {
    launch,
    log,
    killAll: () => {
      for (const k of exitAll) k();
      exitAll = [];
    },
  };
}

function setup(dir?: string, can?: { resume?: boolean; load?: boolean }) {
  const root = dir ?? fs.mkdtempSync(path.join(os.tmpdir(), "chat-"));
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "proj-"));
  const events = new EventHub();
  const pushed: { type: string; payload: unknown }[] = [];
  events.subscribe((e) => pushed.push({ type: e.type, payload: e.payload }));
  const owner = new OwnerService(new JsonFile(root, "owner.json"), events);
  let sessions: SessionService | undefined;
  const projects = new ProjectService(
    new JsonFile(root, "projects.json"),
    events,
    {
      pickFolder: async () => work,
      reveal: () => {},
      onRemoved: (id) => sessions?.removeProject(id),
    },
  );
  const agents = fakeAgents(can);
  const mounts: string[] = [];
  sessions = new SessionService({
    store: new SessionStore(path.join(root, "sessions")),
    projects: () => projects,
    owner,
    events,
    launch: agents.launch,
    installed: async (cmd) => cmd !== "agy",
    version: "0.0.0",
    idleMs: 60_000,
    quietMs: 60,
    mounts: {
      ensure: (_label, token) => token ?? `tok${mounts.push("x")}`,
      remove: (token) => mounts.push(`removed ${token}`),
      servers: (token, http) => [
        http
          ? {
              type: "http",
              name: "deskmate",
              url: `http://x/${token}`,
              headers: [],
            }
          : { name: "deskmate", command: "deskmate", args: [], env: [] },
      ],
      toolCount: async () => 3,
    },
  });
  return {
    root,
    work,
    events,
    pushed,
    owner,
    projects,
    sessions,
    agents,
    mounts,
  };
}

async function until<T>(fn: () => T | undefined, ms = 2000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const got = fn();
    if (got) return got;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** 正文条目的全文（块之间隔一个空行） */
const textOf = (i: ChatItem | undefined) =>
  i?.kind === "text" ? allBlocks(i.blocks).join("\n\n") : undefined;

const items = (s: SessionService, id: string) =>
  foldChat(s.get(id).events).items;

test("新建、一轮正文、标题和用量、配置项；没装的 agent 不让建", async () => {
  const { projects, sessions, agents } = setup();
  const p = await projects.add();
  assert.ok(p);
  await assert.rejects(sessions.create(p.id, "agy"), /agentMissing/);
  const meta = await sessions.create(p.id, "codex");
  await until(() => sessions.list()[0]?.status === "ready");
  assert.equal(sessions.list()[0]?.config[0]?.value, "ask");
  // 挂载按 agent 报的 http 挑
  assert.match(agents.log[0] ?? "", /"type":"http"/);
  sessions.send(meta.id, "hello");
  assert.throws(() => sessions.send(meta.id, "again"), /busy/);
  await until(
    () =>
      !sessions.get(meta.id).meta.status.match(/running|starting/) &&
      sessions.get(meta.id).events.some((e) => e.type === "turnEnd"),
  );
  const got = items(sessions, meta.id);
  assert.deepEqual(
    got.map((i) => i.kind),
    ["user", "text"],
  );
  assert.equal(textOf(got[1]), "Hi (ask)");
  const after = sessions.get(meta.id).meta;
  assert.equal(after.title, "打招呼");
  assert.deepEqual(after.usage, { used: 10, size: 1000 });
  const env = await sessions.environment(meta.id);
  assert.equal(env.agent.version, "1.2.3");
  assert.equal(env.mcpTools, 3);
  sessions.shutdown();
});

test("权限卡：主人答了才继续，答复不对得上请求的拒收", async () => {
  const { projects, sessions, owner } = setup();
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  sessions.send(meta.id, "perm");
  const req = await until(() => owner.list()[0]);
  assert.equal(req.ask.kind === "permission" && req.ask.input, "rm a.txt");
  await until(() => sessions.get(meta.id).meta.status === "waiting");
  assert.throws(
    () => owner.answer(req.id, { kind: "permission", optionId: "maybe" }),
    /invalid/,
  );
  assert.throws(
    () => owner.answer(req.id, { kind: "form", action: "accept" }),
    /invalid/,
  );
  owner.answer(req.id, { kind: "permission", optionId: "yes" });
  await until(() =>
    sessions.get(meta.id).events.some((e) => e.type === "turnEnd"),
  );
  const got = items(sessions, meta.id);
  const group = got.find((i) => i.kind === "tools");
  const tool = group?.kind === "tools" ? group.tools[0] : undefined;
  assert.ok(tool);
  assert.deepEqual(
    [tool.status, tool.output, tool.exit, tool.input],
    ["completed", "removed", 0, "rm a.txt"],
  );
  const ask = got.find((i) => i.kind === "ask");
  assert.equal(ask?.kind === "ask" && ask.state, "answered");
  assert.equal(owner.list().length, 0);
  assert.throws(
    () => owner.answer(req.id, { kind: "permission", optionId: "yes" }),
    /askNotFound/,
  );
  sessions.shutdown();
});

test("提问表单：答复原样交给 agent", async () => {
  const { projects, sessions, owner } = setup();
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  sessions.send(meta.id, "ask");
  const req = await until(() => owner.list()[0]);
  owner.answer(req.id, {
    kind: "form",
    action: "accept",
    content: { q1: "2" },
  });
  await until(() =>
    sessions.get(meta.id).events.some((e) => e.type === "turnEnd"),
  );
  const text = items(sessions, meta.id).find((i) => i.kind === "text");
  assert.equal(textOf(text), 'got {"action":"accept","content":{"q1":"2"}}');
  sessions.shutdown();
});

test("停下：没答的卡片回取消，这一轮以 cancelled 结束", async () => {
  const { projects, sessions, owner, agents } = setup();
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  sessions.send(meta.id, "wait");
  await until(() => owner.list()[0]);
  await sessions.cancel(meta.id);
  await until(() =>
    sessions.get(meta.id).events.some((e) => e.type === "turnEnd"),
  );
  const events = sessions.get(meta.id).events;
  assert.deepEqual(
    events
      .filter((e) => e.type === "answer")
      .map((e) => e.type === "answer" && e.state),
    ["cancelled"],
  );
  assert.equal(
    events.find(
      (e): e is Extract<ChatEvent, { type: "turnEnd" }> => e.type === "turnEnd",
    )?.stop,
    "cancelled",
  );
  assert.ok(agents.log.some((l) => l.includes('"outcome":"cancelled"')));
  sessions.shutdown();
});

test("进程没了：没答的卡片失效；下一句 resume 接上并重设主人选过的配置", async () => {
  const { projects, sessions, owner, agents } = setup();
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  await until(() => sessions.list()[0]?.status === "ready");
  await sessions.update(meta.id, { config: { id: "mode", value: "auto" } });
  assert.ok(agents.log.includes("set mode=auto"));
  sessions.send(meta.id, "perm");
  await until(() => owner.list()[0]);
  agents.killAll();
  await until(() =>
    sessions.get(meta.id).events.some((e) => e.type === "turnEnd"),
  );
  const ask = items(sessions, meta.id).find((i) => i.kind === "ask");
  assert.equal(ask?.kind === "ask" && ask.state, "expired");
  assert.ok(
    items(sessions, meta.id).some(
      (i) => i.kind === "error" && i.errorKey === "err.chat.agentExited",
    ),
  );
  // 下一句：新进程 resume 旧会话，mode 回到默认后重设成 auto
  sessions.send(meta.id, "hello");
  await until(
    () =>
      sessions.get(meta.id).events.filter((e) => e.type === "turnEnd")
        .length === 2,
  );
  assert.ok(agents.log.includes("resume acp-1"));
  const texts = items(sessions, meta.id).filter((i) => i.kind === "text");
  assert.equal(textOf(texts.at(-1)), "Hi (auto)");
  sessions.shutdown();
});

for (const [name, can, expect] of [
  [
    "只会 load：用 load 接上，回放的旧话不再记一次",
    { load: true },
    "load acp-1",
  ],
  ["resume、load 都不会：告诉主人上下文没了，开个新会话", {}, "new"],
] as const) {
  test(`进程没了再说话，${name}`, async () => {
    const { projects, sessions, agents } = setup(undefined, can);
    const p = await projects.add();
    const meta = await sessions.create(p?.id ?? "", "codex");
    await until(() => sessions.list()[0]?.status === "ready");
    agents.killAll();
    await until(() => sessions.list()[0]?.status === "idle");
    const before = agents.log.length;
    sessions.send(meta.id, "hello");
    await until(() =>
      sessions.get(meta.id).events.some((e) => e.type === "turnEnd"),
    );
    const reopened = agents.log.slice(before);
    assert.ok(
      reopened.some((l) => l.startsWith(expect)),
      reopened.join(" | "),
    );
    const got = items(sessions, meta.id);
    assert.equal(textOf(got.find((i) => i.kind === "text")), "Hi (ask)");
    assert.equal(
      got.some(
        (i) => i.kind === "error" && i.errorKey === "err.chat.contextLost",
      ),
      expect === "new",
    );
    sessions.shutdown();
  });
}

test("改配置项：不在选项里的拒收", async () => {
  const { projects, sessions } = setup();
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  await until(() => sessions.list()[0]?.status === "ready");
  await assert.rejects(
    sessions.update(meta.id, { config: { id: "mode", value: "yolo" } }),
    /invalid/,
  );
  sessions.shutdown();
});

test("app 重启：存盘里没答的提问记成失效；记录读得回来", async () => {
  const first = setup();
  const p = await first.projects.add();
  const meta = await first.sessions.create(p?.id ?? "", "codex");
  first.sessions.send(meta.id, "perm");
  await until(() => first.owner.list()[0]);
  first.owner.flush();
  first.sessions.shutdown();
  first.projects.flush();
  // 同一个数据目录再起一遍
  const again = setup(first.root);
  assert.equal(again.owner.list().length, 0);
  const ask = items(again.sessions, meta.id).find((i) => i.kind === "ask");
  assert.equal(ask?.kind === "ask" && ask.state, "expired");
  assert.equal(items(again.sessions, meta.id)[0]?.kind, "user");
  again.sessions.shutdown();
});

test("移除项目：它的对话和 MCP 挂载一起删", async () => {
  const { projects, sessions, mounts } = setup();
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  await until(() => sessions.list()[0]?.status === "ready");
  projects.delete(p?.id ?? "");
  assert.equal(sessions.list().length, 0);
  assert.ok(mounts.includes("removed tok1"));
  assert.throws(() => sessions.get(meta.id), /sessionNotFound/);
});

test("轮外的话：记成隐含的一轮，期间状态是工作中，安静了补 turnEnd；主人再说话先收尾", async () => {
  const { projects, sessions, pushed } = setup();
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  await until(() => sessions.list()[0]?.status === "ready");
  sessions.send(meta.id, "aside");
  await until(
    () =>
      sessions.get(meta.id).events.filter((e) => e.type === "turnEnd")
        .length === 1,
  );
  await until(() =>
    sessions.get(meta.id).events.some((e) => e.type === "text"),
  );
  await until(() => sessions.list()[0]?.status === "running");
  const types = () => sessions.get(meta.id).events.map((e) => e.type);
  assert.deepEqual(types(), [
    "user",
    "turnStart",
    "turnEnd",
    "turnStart",
    "text",
  ]);
  assert.equal(foldChat(sessions.get(meta.id).events).running, true);
  // 读的时候会先把攒着的交出去，所以两段正文可能分成两条；叠出来是一段
  await until(() => types().filter((t) => t === "turnEnd").length === 2);
  assert.equal(types().at(-1), "turnEnd");
  assert.equal(sessions.list()[0]?.status, "ready");
  const got = items(sessions, meta.id);
  assert.equal(textOf(got[1]), "later more");
  // 主人在轮外的话没说完时又说话：先补上 turnEnd 再开新的一轮
  sessions.send(meta.id, "aside");
  await until(() => types().filter((t) => t === "turnStart").length === 4);
  sessions.send(meta.id, "hello");
  assert.deepEqual(types().slice(-4), ["text", "turnEnd", "user", "turnStart"]);
  await until(
    () =>
      !foldChat(sessions.get(meta.id).events).running &&
      sessions.list()[0]?.status === "ready",
    3000,
  );
  // 清单的推送同一拍里并成一次
  const before = pushed.filter((e) => e.type === "sessions.changed").length;
  await sessions.update(meta.id, { title: "a" });
  await sessions.update(meta.id, { title: "b" });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(
    pushed.filter((e) => e.type === "sessions.changed").length - before,
    2,
  );
  sessions.shutdown();
});
