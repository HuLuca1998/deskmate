import fs from "node:fs";
import path from "node:path";
import { keepTail, LIMITS } from "../../contract/chat/events.ts";
import { isRec } from "../../contract/chat/shape.ts";
import { type AgentAdapter, rawExitCode } from "./adapter.ts";

const OTHER = "_other";

/**
 * Antigravity（agy 1.5 实测，adr-002）：
 * - 命令行在 `rawInput.CommandLine`（不是标准的 command）；
 * - 输出和退出码在 `rawOutput: {output, exit_code}`，content 里没有；
 * - 提问表单里「其他」的补充文字是单独一题，名字是 `<题>_other`，一直能填。
 *
 * 派子 agent（adr-026 §2，agy 1.5.27 实测）：
 * - 忙时再发一轮话会并进当前这一轮，没有专门的插话方法；
 * - 追加系统提示词只认 `_meta.antigravity.systemPrompt.append`，写错不报错、只是不生效；
 * - 自带的子 agent 靠钩子拦：一个带 `.agents/hooks.json` 的目录作为额外目录挂进会话，
 *   `PreToolUse` 对那几个工具回 deny。钩子只匹配这几个工具名：别的工具不过钩子
 *   （钩子不输出决定会被当成拒绝，所以绝不能匹配全部）。
 */

/** 能起别的 agent 的几个工具（后两个没单独实测过 deny） */
const NATIVE_AGENT_TOOLS = [
  "invoke_subagent",
  "define_subagent",
  "swarm",
  "run_workflow",
];
const DENY = JSON.stringify({
  decision: "deny",
  reason:
    "Built-in sub-agents are disabled in this workspace. To delegate, use the Deskmate tools from the deskmate MCP server instead.",
});
/** 钩子配置：命令只是原样打出一句固定的决定，不读输入、不依赖 Deskmate 活着 */
const HOOKS = {
  "deskmate-no-native-agents": {
    PreToolUse: [
      {
        matcher: NATIVE_AGENT_TOOLS.join("|"),
        hooks: [{ type: "command", command: `echo '${DENY}'`, timeout: 5 }],
      },
    ],
  },
};
export const agy: AgentAdapter = {
  id: "agy",
  name: "Antigravity",
  command: "agy",
  args: ["acp"],
  icon: {
    app: "Antigravity.app",
    file: "Contents/Resources/app.asar",
    asarEntry: "trayTemplate@2x.png",
  },

  whenBusy: "merge",

  systemPromptMeta: (text) => ({
    antigravity: { systemPrompt: { append: text } },
  }),

  noNativeAgentsDir(dir) {
    const file = path.join(dir, ".agents", "hooks.json");
    const want = `${JSON.stringify(HOOKS, null, 2)}\n`;
    let have: string | undefined;
    try {
      have = fs.readFileSync(file, "utf8");
    } catch {
      // 还没写过
    }
    if (have !== want) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, want);
    }
    return dir;
  },

  nativeAgentCall: (raw) =>
    typeof raw.name === "string" && NATIVE_AGENT_TOOLS.includes(raw.name),

  tool(raw, p) {
    const line = isRec(raw.rawInput) ? raw.rawInput.CommandLine : undefined;
    if (typeof line === "string") p.input = line.slice(0, LIMITS.input);
    const out = isRec(raw.rawOutput) ? raw.rawOutput.output : undefined;
    if (typeof out === "string" && p.output === undefined)
      p.output = keepTail(out, LIMITS.output);
    const exit = rawExitCode(raw);
    if (exit !== undefined) p.exit = exit;
  },

  // agy 把我们网关的工具叫 mcp_deskmate_<工具>（adr-016 实测），调之前每次都先问一遍权限
  gatewayTool(raw) {
    return [
      raw.title,
      raw.toolCallId,
      isRec(raw.rawInput) ? raw.rawInput.ToolName : undefined,
    ].some((v) => typeof v === "string" && v.includes("mcp_deskmate_"));
  },

  formHint(name, _prop, names) {
    const base = name.endsWith(OTHER)
      ? name.slice(0, -OTHER.length)
      : undefined;
    return base && names.has(base) ? { noteFor: base } : undefined;
  },
};
