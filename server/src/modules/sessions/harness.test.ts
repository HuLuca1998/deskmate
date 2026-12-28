import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as acp from "@agentclientprotocol/sdk";
import type { Launch } from "../../chat/acp/process.ts";
import { SessionStore } from "../../chat/store.ts";
import { allBlocks } from "../../contract/chat/blocks.ts";
import { type ChatItem, foldChat } from "../../contract/chat/fold.ts";
import { EventHub } from "../../http/events-hub.ts";
import { JsonFile } from "../../store/json-file.ts";
import { steering } from "../../testing/steering.ts";
import { OwnerService } from "../owner/service.ts";
import { ProjectService } from "../projects/service.ts";
import { MODES } from "./harness-modes.test.ts";
import { type SessionDeps, SessionService } from "./service.ts";

/**
 * 会话服务测试共用的装配（这个文件里没有测试）：进程内的假 agent（acp.agent()）代替 codex、agy，
 * 加上项目、主人、存盘都是真的 SessionService。
 */

const m = acp.methods;
/** 假 agent：按发来的话决定这一轮干什么。agent 那边的会话跨进程留着（resume、load 用）；can 决定会哪种接法 */
export interface FakeCan {
  resume?: boolean;
  load?: boolean;
  /** 认标准的追加系统提示词、额外目录（握手时报） */
  systemPrompt?: boolean;
  dirs?: boolean;
  /** 认 codex 的插话（_session/steering，非标准 ACP）：一轮进行中收下一句 */
  steer?: boolean;
}

export function fakeAgents(can: FakeCan = { resume: true }) {
  const known = new Set<string>();
  const log: string[] = [];
  /** 起进程带的环境、建和接会话多带的字段、收到的每句话：派活那一套的测试看这里（不进 log，老测试按 log 的顺序断言） */
  const seen = {
    env: [] as Record<string, string>[],
    setups: [] as Record<string, unknown>[],
    prompts: [] as string[],
    /** 和 prompts 一一对应：那句话带的内容块种类 */
    blocks: [] as string[][],
    cwds: [] as unknown[],
  };
  const setupOf = (method: string, p: Record<string, unknown>) => {
    seen.cwds.push(p.cwd);
    seen.setups.push({
      method,
      systemPrompt: p.systemPrompt,
      meta: p._meta,
      dirs: p.additionalDirectories,
    });
  };
  /** 测试中途打开的故障：newSession 是建会话、接会话都报这个错；hangInit / hangResume 是握手、接旧会话一直不回 */
  const faults: {
    newSession?: string;
    hangInit?: boolean;
    hangResume?: boolean;
  } = {};
  /** TASK:hold <名字> 的那一轮在等的放行 */
  const holds = new Map<string, () => void>();
  /** agent 收到的每一轮原话（含内核附在前面的） */
  const prompts: string[] = [];
  let exitAll: (() => void)[] = [];
  /** 下一次 /compact 怎么收场：不设就是正常结束 */
  const compact: { next?: () => Promise<string> } = {};
  /** 新建会话停在半路，等它放行：测「进程还在起」 */
  const opening: { gate?: Promise<void> } = {};
  const launch: Launch = (spec) => {
    seen.env.push({ ...spec.env });
    let mode = "ask";
    let cancelled: (() => void) | undefined;
    const exits: ((d: string) => void)[] = [];
    const config = () => [{ ...MODES, currentValue: mode }];
    const app = acp
      .agent({ name: "fake" })
      .onRequest(m.agent.initialize, async () => {
        if (faults.hangInit) await new Promise(() => {});
        return {
          protocolVersion: acp.PROTOCOL_VERSION,
          agentCapabilities: {
            sessionCapabilities: {
              ...(can.resume ? { resume: {} } : {}),
              ...(can.systemPrompt ? { systemPrompt: {} } : {}),
              ...(can.dirs ? { additionalDirectories: {} } : {}),
            },
            loadSession: can.load === true,
            mcpCapabilities: { http: true },
          },
          agentInfo: { name: "fake-agent", version: "1.2.3" },
        };
      })
      .onRequest(m.agent.session.new, async (ctx) => {
        await opening.gate;
        log.push(`new mcp=${JSON.stringify(ctx.params.mcpServers)}`);
        setupOf("new", ctx.params as Record<string, unknown>);
        if (faults.newSession)
          throw new acp.RequestError(-32000, faults.newSession);
        const sessionId = `acp-${known.size + 1}`;
        known.add(sessionId);
        return { sessionId, configOptions: config() };
      })
      .onRequest(m.agent.session.resume, async (ctx) => {
        log.push(`resume ${ctx.params.sessionId}`);
        setupOf("resume", ctx.params as Record<string, unknown>);
        if (faults.hangResume) await new Promise(() => {});
        if (!known.has(ctx.params.sessionId) || faults.newSession)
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
      // codex 的插话（非标准 ACP）：can.steer 才收
      .onRequest(...steering((t) => can.steer && log.push(`steer ${t}`)))
      .onRequest(m.agent.session.prompt, async (ctx) => {
        const sid = ctx.params.sessionId;
        const first = ctx.params.prompt[0];
        const text = first?.type === "text" ? first.text : "";
        seen.prompts.push(text);
        seen.blocks.push(ctx.params.prompt.map((b) => b.type));
        prompts.push(text);
        const say = (t: string) =>
          ctx.client.notify(m.client.session.update, {
            sessionId: sid,
            update: {
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: t },
            },
          });
        // 派活的测试（dispatch.test.ts）：话里带 TASK:<做什么> <参数>，外面可以包着信封
        const task = /TASK:(\w+) ?([^\n]*)/.exec(text);
        if (task?.[1] === "echo") {
          // 先说一句开场白、调一次工具，再给结果：汇报只该取最后那一句
          await say("opening the file. ");
          await ctx.client.notify(m.client.session.update, {
            sessionId: sid,
            update: {
              sessionUpdate: "tool_call",
              toolCallId: `t-${seen.prompts.length}`,
              title: "read",
              kind: "read",
              status: "completed",
            },
          });
          await say(`done ${task[2]}`);
          return { stopReason: "end_turn" };
        }
        if (task?.[1] === "perm") {
          const r = await ctx.client.request(
            m.client.session.requestPermission,
            {
              sessionId: sid,
              toolCall: {
                toolCallId: "tp",
                title: "rm b.txt",
                kind: "execute",
                rawInput: { command: "rm b.txt" },
              },
              options: [
                { optionId: "yes", name: "Yes", kind: "allow_once" },
                { optionId: "no", name: "No", kind: "reject_once" },
              ],
            },
          );
          await say(`perm ${JSON.stringify(r.outcome)}`);
          return { stopReason: "end_turn" };
        }
        if (task?.[1] === "ask") {
          const r = await ctx.client.request(m.client.elicitation.create, {
            sessionId: sid,
            mode: "form",
            message: "which language?",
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
        if (task?.[1] === "spin") {
          // TASK:spin <几次> <fail|ok>：同一个调用连着做这么多次，中途被取消就停
          const [times, how] = (task[2] ?? "").split(" ");
          let stop = false;
          cancelled = () => {
            stop = true;
          };
          for (let i = 0; i < Number(times) && !stop; i++) {
            await ctx.client.notify(m.client.session.update, {
              sessionId: sid,
              update: {
                sessionUpdate: "tool_call",
                toolCallId: `s-${seen.prompts.length}-${i}`,
                title: "curl example.test",
                kind: "execute",
                rawInput: { command: "curl example.test" },
                status: how === "fail" ? "failed" : "completed",
              },
            });
            await new Promise((r) => setTimeout(r, 5));
          }
          if (stop) return { stopReason: "cancelled" };
          await say("spun");
          return { stopReason: "end_turn" };
        }
        if (task?.[1] === "deaf") {
          // 卡死的 agent：不理取消，这一轮永远不回
          cancelled = undefined;
          await new Promise(() => {});
        }
        if (task?.[1] === "crash") throw new Error("prompt blew up");
        if (task?.[1] === "hold") {
          // 一直干到外面放行（holds）或被取消
          const how = await new Promise<string>((res) => {
            holds.set(task[2] ?? "", () => res("released"));
            cancelled = () => res("cancelled");
          });
          if (how === "cancelled") return { stopReason: "cancelled" };
          await say(`held ${task[2]}`);
          return { stopReason: "end_turn" };
        }
        if (text.includes("is being archived")) {
          // 归档前请它补评分的那一轮：挂着，等测试替它调完 agents__rate 再放行
          await new Promise<void>((res) => {
            holds.set("archive", res);
            cancelled = res;
          });
          return { stopReason: "end_turn" };
        }
        if (task?.[1] === "leak") {
          // 自带子会话漏出来的：带着别的会话 id 的消息和权限请求，然后等着被停
          const other = `${sid}:subagent:01a2`;
          // 第一条漏出来的消息就可能招来取消：先挂好
          const stopped = new Promise<void>((res) => {
            cancelled = res;
          });
          await ctx.client.notify(m.client.session.update, {
            sessionId: other,
            update: {
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: "leaked words" },
            },
          });
          const r = await ctx.client.request(
            m.client.session.requestPermission,
            {
              sessionId: other,
              toolCall: {
                toolCallId: "tl",
                title: "rm leaked",
                kind: "execute",
              },
              options: [{ optionId: "yes", name: "Yes", kind: "allow_once" }],
            },
          );
          log.push(`leak perm ${JSON.stringify(r.outcome)}`);
          await stopped;
          return { stopReason: "cancelled" };
        }
        if (task?.[1] === "native") {
          // codex 自带子 agent 的那张卡（adr-026 §2.1 实测的形状），然后等着被停
          await ctx.client.notify(m.client.session.update, {
            sessionId: sid,
            update: {
              sessionUpdate: "tool_call",
              toolCallId: "call_native",
              title: "Start subagent a",
              kind: "other",
              status: "in_progress",
              rawInput: {
                agentThreadId: "01a2",
                agentPath: "/root/a",
                activityKind: "started",
              },
            },
          });
          await new Promise<void>((res) => {
            cancelled = res;
          });
          return { stopReason: "cancelled" };
        }
        if (text === "/compact" && compact.next)
          return { stopReason: (await compact.next()) as "end_turn" };
        // 「use <数>」：什么都不干，只报用了多少
        const use = /^use (\d+)$/.exec(text);
        if (use) {
          await ctx.client.notify(m.client.session.update, {
            sessionId: sid,
            update: {
              sessionUpdate: "usage_update",
              used: Number(use[1]),
              size: 1_000_000,
            },
          });
          return { stopReason: "end_turn" };
        }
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
              // codex 的写法：输出在 _meta 里一段段来，退出码在 rawOutput
              rawOutput: { exit_code: ok ? 0 : 1 },
              _meta: { terminal_output_delta: { data: ok ? "removed" : "" } },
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
    seen,
    compact,
    opening,
    /** 放行一个 TASK:hold <名字> */
    release: (name: string) => holds.get(name)?.(),
    prompts,
    faults,
    killAll: () => {
      for (const k of exitAll) k();
      exitAll = [];
    },
  };
}

export function setup(
  dir?: string,
  can?: FakeCan,
  idleMs = 60_000,
  agentSettings?: SessionDeps["agentSettings"],
  bridge?: SessionDeps["bridge"],
  projectEnv?: SessionDeps["projectEnv"],
  more?: Partial<SessionDeps>,
) {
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
  const store = new SessionStore(path.join(root, "sessions"));
  sessions = new SessionService({
    store,
    projects: () => projects,
    owner,
    events,
    launch: agents.launch,
    installed: async (cmd) => cmd !== "agy",
    version: "0.0.0",
    idleMs,
    quietMs: 60,
    ...(agentSettings ? { agentSettings } : {}),
    ...(bridge ? { bridge } : {}),
    ...(projectEnv ? { projectEnv } : {}),
    ...more,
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
    /** 对话的存盘：测试要摆出平常走不到的状态时直接写它 */
    store,
  };
}

// 默认等 5 秒：整套测试并着跑、机器忙的时候（真 git 开工作区、起假进程）2 秒不够，隔三差五有测试超时；
// 条件一成立就返回，平时不会多等
export async function until<T>(fn: () => T | undefined, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const got = fn();
    if (got) return got;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** 正文条目的全文（块之间隔一个空行） */
export const textOf = (i: ChatItem | undefined) =>
  i?.kind === "text" ? allBlocks(i.blocks).join("\n\n") : undefined;

export const items = (s: SessionService, id: string) =>
  foldChat(s.get(id).events).items;
