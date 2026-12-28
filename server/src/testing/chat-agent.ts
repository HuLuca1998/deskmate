import * as acp from "@agentclientprotocol/sdk";
import type { Launch } from "../chat/acp/process.ts";
import { callGateway } from "./chat-agent-gateway.ts";
import { memoScene } from "./chat-agent-memo.ts";
import { steering } from "./steering.ts";

/**
 * 自查 --only=chat 用的假 agent（进程内，不起 codex、agy）：按发来的话演一段固定的戏，
 * 好让截图里每种条目、每种卡片都出现，而且每次都一样。真 agent 的实测见 adr-017 补记。
 * 对话登记成 codex，帧也照 codex 的写法发（命令输出在 _meta.terminal_output_delta，agents/codex.ts）。
 * - 「demo」：思考 → 任务清单 → 三条命令（收成一组）→ 改一个文件 → Markdown 正文
 * - 「ask」：一张提问表单（单选带补充、多选、填空），一直等主人
 * - 「perm」：一张权限卡，一直等主人
 * - 「long N」：一条命令加一段正文，马上答完（自查攒几百轮的长对话量滚动）
 * - 「fail」：这一轮直接报错（一行原因）；「fail long」原因有好几行；「fail slow」跑一秒多才报错（期间排着的话该怎么办）
 * - 一轮进行中的「引导」（_session/steering）：收下并回一句「Steered — now also: …」；话以「nosteer」开头的当成收不了
 * - 「memo」：三次 MCP 调用（codex 报成 execute + rawInput.server/tool）：查记忆（结构化结果）、存记忆、读说明（Markdown）。
 *   在 chat-agent-memo.ts；存记忆那次的网关记录和回执由无头入口按 MEMO_SAVE 补上（testing/seed.ts）
 */

const m = acp.methods;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 假 agent 的配置项：三个模型，思考等级各不相同，路由那个没有思考等级 */
function fakeConfig(model: string) {
  const efforts: Record<string, string[]> = {
    "gpt-6.2-sol": ["low", "high"],
    "gpt-6.2-mini": ["low", "medium", "high"],
  };
  const levels = efforts[model];
  return [
    {
      id: "model",
      name: "Model",
      category: "model",
      type: "select" as const,
      currentValue: model,
      options: [
        { value: "gpt-6.2-sol", name: "GPT-6.2 Sol", description: "Flagship" },
        {
          value: "gpt-6.2-mini",
          name: "GPT-6.2 Mini",
          description: "Fast and small",
        },
        {
          value: "gpt-6.2-router",
          name: "GPT-6.2 Router",
          description: "Picks a model for you",
        },
      ],
    },
    {
      id: "mode",
      name: "Mode",
      category: "mode",
      type: "select" as const,
      currentValue: "agent",
      options: [
        { value: "read-only", name: "Read only" },
        { value: "agent", name: "Agent" },
      ],
    },
    ...(levels
      ? [
          {
            id: "reasoning_effort",
            name: "Reasoning",
            category: "thought_level",
            type: "select" as const,
            currentValue: "high",
            options: levels.map((v) => ({
              value: v,
              name: v[0]?.toUpperCase() + v.slice(1),
            })),
          },
        ]
      : []),
    // 真 codex 还带这两个不归类的（2026-12-15 主人截图里见到）：界面上收进「更多设置」
    {
      id: "fast_mode",
      name: "Fast mode",
      type: "select" as const,
      currentValue: "off",
      options: [
        { value: "off", name: "Off" },
        { value: "on", name: "On" },
      ],
    },
    {
      id: "collaboration_mode",
      name: "Collaboration mode",
      type: "select" as const,
      currentValue: "default",
      options: [
        { value: "default", name: "Default" },
        { value: "pair", name: "Pair" },
      ],
    },
  ];
}

/** 演示里 src/hello.ts 改前、改后的内容（是文件内容，不是模板字符串） */
export const HELLO_BEFORE =
  // biome-ignore lint/suspicious/noTemplateCurlyInString: 写进文件的源码原文
  'export const greet = (name = "world") => `hello, ${name}`;\n';
const HELLO_AFTER =
  // biome-ignore lint/suspicious/noTemplateCurlyInString: 写进文件的源码原文
  'export const greet = (name = process.env.NAME ?? "world") => `hello, ${name}`;\n';

const REPLY = `Done. \`hello.ts\` now reads the **environment variable** \`NAME\` and falls back to a default:

\`\`\`ts
export const greet = (name = process.env.NAME ?? "world") => \`hello, \${name}\`;
\`\`\`

| Command | Result |
| --- | --- |
| \`npm test\` | 3 passed |
| \`npm run lint\` | clean |

Next you could:
1. Add a test for \`greet\`
2. Document the default in the README`;
/** 演示里紧跟的第二条消息：没分段的话会接在列表最后一项后面 */
const FOLLOW_UP = "Want me to add that test now?";

/** 每个假会话挂上的 MCP 服务（session/new 给的） */
const gateways = new Map<string, unknown>();
/** 在跑「busy」的会话被取消时叫醒它 */
const stops = new Map<string, () => void>();

export const fakeChatLaunch: Launch = () => {
  const exits: ((d: string) => void)[] = [];
  const app = acp
    .agent({ name: "selfcheck" })
    .onRequest(m.agent.initialize, () => ({
      protocolVersion: acp.PROTOCOL_VERSION,
      // 认 http 的 MCP：会话拿到的就是网关的地址，「tool」那场戏直接调它
      agentCapabilities: {
        // 报了「追加系统提示词」：Deskmate 的规矩（adr-026）走那个字段，不拼在第一句话前面，按原话演的那些戏才认得出
        sessionCapabilities: { resume: {}, systemPrompt: {} },
        mcpCapabilities: { http: true },
        // 收图片、内嵌文件（adr-033 §5），和真 codex 报的一样
        promptCapabilities: { image: true, embeddedContext: true },
      },
      agentInfo: { name: "Codex", version: "2.13.0" },
    }))
    .onRequest(m.agent.session.new, (ctx) => {
      const sessionId = `selfcheck-${Date.now()}`;
      gateways.set(sessionId, ctx.params.mcpServers);
      return { sessionId, configOptions: fakeConfig("gpt-6.2-sol") };
    })
    // 设置里拉模型表（adr-019）要一个个切模型看思考等级
    .onRequest(m.agent.session.setConfigOption, (ctx) => ({
      configOptions: fakeConfig(
        ctx.params.configId === "model"
          ? String(ctx.params.value)
          : "gpt-6.2-sol",
      ),
    }))
    .onNotification(m.agent.session.cancel, (ctx) =>
      stops.get(ctx.params.sessionId)?.(),
    )
    // 一轮进行中主人「引导」进来的一句（product.md 第 156 条）：收下，回一句看得见的；「nosteer」开头的当这家收不了
    .onRequest(
      ...steering(async (said, say) => {
        if (said.startsWith("nosteer")) return false;
        // 和真 codex 一样先答应、再开口：那句话在对话里排在它的回应前面
        setTimeout(() => void say(`Steered — now also: ${said}`), 30);
        return true;
      }),
    )
    .onRequest(m.agent.session.prompt, async (ctx) => {
      const sessionId = ctx.params.sessionId;
      const first = ctx.params.prompt[0];
      const said = first?.type === "text" ? first.text : "";
      // 上级 agent 派来的活外面包着 Deskmate 的信封（adr-026 §3.8）：按里面那句话演
      // 外部管理者派的活（adr-036）：任务书里「[Task from the manager]」下面那一段才是要演的话
      const text =
        (said.split("not typed by the owner:\n\n").at(-1) ?? said)
          .split("[Task from the manager]\n\n")
          .at(-1)
          ?.split("\n\n")[0]
          ?.trim() ?? "";
      const update = (u: Record<string, unknown>) =>
        ctx.client.notify(m.client.session.update, {
          sessionId,
          update: u as never,
        });
      // 「blocks」或带了附件、@ 引用：回收到的内容块种类，测附件交给 agent 的样子（adr-033 §5）
      if (
        text.startsWith("blocks") ||
        first?.type !== "text" ||
        ctx.params.prompt.length > 1
      ) {
        const kinds = ctx.params.prompt.map((b) =>
          b.type === "resource_link" ? `link:${b.name}` : b.type,
        );
        await update({
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: `BLOCKS ${kinds.join(" ")}` },
        });
        return { stopReason: "end_turn" };
      }
      // 「fail」：这一轮报错，对话里记一条「没能启动或回应」带原因；「fail long」的原因有好几行
      if (text.startsWith("fail")) {
        if (text.includes("slow")) await wait(1200);
        throw new acp.RequestError(
          -32000,
          text.includes("long")
            ? "model overloaded\n  at stream (codex.js:12)\n  at turn (codex.js:40)"
            : "model overloaded, try again in a minute",
        );
      }
      // 「refs <路径:行> <路径>」：正文里带两种文件引用（反引号路径带行号、Markdown 链接），点了该在右边打开
      if (text.startsWith("refs ")) {
        const [, code = "", doc = ""] = text.split(" ");
        await update({
          sessionUpdate: "agent_message_chunk",
          content: {
            type: "text",
            text: `The entry is \`${code}\`, and the notes are in [the notes](${doc}).`,
          },
        });
        return { stopReason: "end_turn" };
      }
      // 「tool <名字> <JSON 参数>」：经会话挂上的 MCP 网关真调一个工具，结果当正文回出来
      if (text.startsWith("tool ")) {
        const [, name = "", raw = "{}"] =
          /^tool (\S+) ?(.*)$/s.exec(text) ?? [];
        const out = await callGateway(gateways.get(sessionId), name, raw);
        await update({
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: `TOOL ${name} ${out}` },
        });
        return { stopReason: "end_turn" };
      }
      // 「busy <秒>」：跑一条一直不完的命令（活单的「在干」），到点或被取消才收
      if (text.startsWith("busy")) {
        const id = `busy-${Date.now()}`;
        await update({
          sessionUpdate: "tool_call",
          toolCallId: id,
          title: "npm run build",
          kind: "execute",
          status: "in_progress",
          rawInput: { command: "npm run build" },
        });
        const how = await Promise.race([
          wait(Number(text.split(" ")[1] ?? 60) * 1000).then(() => "end_turn"),
          new Promise<string>((r) =>
            stops.set(sessionId, () => r("cancelled")),
          ),
        ]);
        stops.delete(sessionId);
        return { stopReason: how as "end_turn" };
      }
      if (text === "memo") {
        await memoScene(update);
        return { stopReason: "end_turn" };
      }
      if (text === "demo") {
        await update({
          sessionUpdate: "session_info_update",
          title: "Make greet read an env var",
        });
        for (const piece of [
          "Let me look at how hello.ts is written, ",
          "then decide what to change.",
        ]) {
          await update({
            sessionUpdate: "agent_thought_chunk",
            content: { type: "text", text: piece },
          });
          await wait(400);
        }
        const plan = (done: number) =>
          update({
            sessionUpdate: "plan",
            entries: [
              "Read hello.ts",
              "Read the env var instead",
              "Run tests and lint",
            ].map((content, i) => ({
              content,
              priority: "medium",
              status:
                i < done ? "completed" : i === done ? "in_progress" : "pending",
            })),
          });
        await plan(0);
        const commands = [
          ["ls src", "hello.ts\nindex.ts\n"],
          ["cat src/hello.ts", HELLO_BEFORE],
          ["git status --short", ""],
        ] as const;
        for (const [i, [cmd, out]] of commands.entries()) {
          const id = `cmd-${i}`;
          await update({
            sessionUpdate: "tool_call",
            toolCallId: id,
            title: cmd,
            kind: "execute",
            status: "in_progress",
            rawInput: { command: cmd },
          });
          await update({
            sessionUpdate: "tool_call_update",
            toolCallId: id,
            status: "completed",
            rawOutput: { exit_code: 0 },
            _meta: { terminal_output_delta: { data: out } },
          });
        }
        await plan(1);
        await update({
          sessionUpdate: "tool_call",
          toolCallId: "edit-1",
          title: "Edit src/hello.ts",
          kind: "edit",
          status: "completed",
          locations: [{ path: "src/hello.ts" }],
          content: [
            {
              type: "diff",
              path: "src/hello.ts",
              oldText: HELLO_BEFORE,
              newText: HELLO_AFTER,
            },
          ],
        });
        await plan(2);
        await update({
          sessionUpdate: "tool_call",
          toolCallId: "test-1",
          title: "npm test",
          kind: "execute",
          status: "completed",
          rawInput: { command: "npm test" },
          rawOutput: { exit_code: 0 },
          _meta: {
            terminal_output_delta: {
              data: "✔ greet (0.4ms)\n✔ greet env (0.1ms)\n✔ greet default (0.1ms)\nℹ pass 3\n",
            },
          },
        });
        await plan(3);
        for (const piece of REPLY.match(/[\s\S]{1,40}/g) ?? []) {
          await update({
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: piece },
            messageId: "reply-1",
          });
          await wait(20);
        }
        // 紧跟着的第二条消息（换了 messageId）：界面上该另起一段，不接在上一句后面
        await update({
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: FOLLOW_UP },
          messageId: "reply-2",
        });
        await update({
          sessionUpdate: "usage_update",
          used: 41_200,
          size: 400_000,
        });
        return { stopReason: "end_turn" };
      }
      // 「full」：上下文用掉大半；「/compact」：压缩之后降下来（product.md 第 153 条）
      if (text === "full" || text === "/compact") {
        await wait(300);
        await update({
          sessionUpdate: "usage_update",
          used: text === "full" ? 330_000 : 18_400,
          size: 400_000,
        });
        return { stopReason: "end_turn" };
      }
      // 「live」：面板开着时流一段正文（几个字一推），跑一条命令，紧接着要权限：量卡片冒出来那一刻的布局
      if (text === "live") {
        // 一轮里发了计划、又停在等权限：计划钉在输入框上方
        await update({
          sessionUpdate: "plan",
          entries: [
            ["Read the build script", "completed"],
            ["Clean the dist folder", "in_progress"],
            ["Rebuild and run the tests", "pending"],
          ].map(([content, status]) => ({
            content,
            priority: "medium",
            status,
          })),
        });
        for (let i = 0; i < REPLY.length; i += 6) {
          await update({
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: REPLY.slice(i, i + 6) },
          });
          await wait(16);
        }
        await update({
          sessionUpdate: "tool_call",
          toolCallId: "live-1",
          title: "rm -rf dist/",
          kind: "execute",
          status: "pending",
          rawInput: { command: "rm -rf dist/" },
        });
        await ctx.client.request(m.client.session.requestPermission, {
          sessionId,
          toolCall: {
            toolCallId: "live-1",
            title: "rm -rf dist/",
            kind: "execute",
          },
          options: [
            { optionId: "allow", name: "Allow once", kind: "allow_once" },
            { optionId: "deny", name: "Deny", kind: "reject_once" },
          ],
        });
        return { stopReason: "end_turn" };
      }
      // 「long N」：长对话用，一条命令加一段带代码、列表的正文，不停顿（攒几百轮量滚动）
      if (text.startsWith("long")) {
        const id = `long-${text}`;
        await update({
          sessionUpdate: "tool_call",
          toolCallId: id,
          title: `npm test -- ${text}`,
          kind: "execute",
          status: "completed",
          rawInput: { command: `npm test -- ${text}` },
          rawOutput: { exit_code: 0 },
          _meta: { terminal_output_delta: { data: "3 passed\n" } },
        });
        for (const piece of [
          `### ${text}\n\nChecked **${text}**: the \`greet\` call still returns a string.\n\n`,
          "```ts\nconst out = greet();\nconsole.log(out);\n```\n\n",
          "- tests pass\n- lint is clean\n",
        ])
          await update({
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: piece },
          });
        return { stopReason: "end_turn" };
      }
      if (text === "ask") {
        await update({
          sessionUpdate: "agent_thought_chunk",
          content: {
            type: "text",
            text: "I should ask about preferences first.",
          },
        });
        await wait(300);
        const r = await ctx.client.request(m.client.elicitation.create, {
          sessionId,
          mode: "form",
          message: "A few things before I start",
          requestedSchema: {
            type: "object",
            required: ["lang"],
            properties: {
              lang: {
                type: "string",
                title: "Which language for the new project?",
                oneOf: [
                  {
                    const: "ts",
                    title: "TypeScript",
                    description: "Matches the rest of the repo",
                  },
                  {
                    const: "go",
                    title: "Go",
                    description: "Single binary, easy to ship",
                  },
                ],
              },
              lang_other: { type: "string", title: "Other" },
              targets: {
                type: "array",
                title: "Which platforms should it support?",
                items: {
                  anyOf: [
                    { const: "mac", title: "macOS" },
                    { const: "win", title: "Windows" },
                    { const: "linux", title: "Linux" },
                  ],
                },
              },
              name: {
                type: "string",
                title: "What should the project be called?",
              },
            },
          },
        } as never);
        await update({
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: `Got it: ${JSON.stringify(r)}` },
        });
        return { stopReason: "end_turn" };
      }
      if (text === "perm") {
        await update({
          sessionUpdate: "tool_call",
          toolCallId: "rm-1",
          title: "rm -rf build/",
          kind: "execute",
          status: "pending",
          rawInput: { command: "rm -rf build/" },
        });
        const r = await ctx.client.request(m.client.session.requestPermission, {
          sessionId,
          toolCall: {
            toolCallId: "rm-1",
            title: "rm -rf build/",
            kind: "execute",
            rawInput: { command: "rm -rf build/" },
          },
          options: [
            { optionId: "allow", name: "Allow once", kind: "allow_once" },
            { optionId: "always", name: "Always allow", kind: "allow_always" },
            { optionId: "deny", name: "Deny", kind: "reject_once" },
          ],
        });
        await update({
          sessionUpdate: "agent_message_chunk",
          content: {
            type: "text",
            text: `Permission result: ${JSON.stringify(r.outcome)}`,
          },
        });
        return { stopReason: "end_turn" };
      }
      return { stopReason: "end_turn" };
    });
  return {
    target: app,
    kill: () => {
      for (const cb of exits.splice(0)) cb("killed");
    },
    onExit: (cb) => exits.push(cb),
  };
};
