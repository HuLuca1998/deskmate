import fs from "node:fs";
import path from "node:path";
import { keepTail, LIMITS } from "../../contract/chat/events.ts";
import { isRec } from "../../contract/chat/shape.ts";
import type { Access } from "../dispatch/access.ts";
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

/** 网关挂给 agent 时用的服务名（modules/mcp/api.ts 的 mountServers） */
const GATEWAY = "deskmate";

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
const AGY_ACCESS: Record<string, Access | undefined> = {
  default: "ask",
  plan: "ask",
  "accept-edits": "edit",
  auto: "auto",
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

  // 1.5.30 实测：AGY_CLI_AUTO_COMPACT_OVERRIDE 只有终端版认，acp 下不理它，所以不写 compactEnv；
  // `/compact` 在 acp 下管用，但不发任何消息
  compactSilent: true,

  // 1.5.27 实测的四个模式；plan 只做计划，按最低一档；agy 没有「全都不问」的模式
  access: (mode) => AGY_ACCESS[mode],
  // plan 只做计划不干活，ask 一档用 default
  modeFor: (tier) =>
    tier === "full"
      ? undefined
      : Object.entries(AGY_ACCESS).find(
          ([m, a]) => a === tier && m !== "plan",
        )?.[0],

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
    // 我们网关的工具：agy 叫它 mcp_deskmate_<工具>；参数落在哪还没实测，只按名字配对（adr-028 §5）
    const name = gatewayName(raw);
    if (name) {
      p.kind = "mcp";
      p.mcp = { server: "deskmate", tool: name };
    }
  },

  // agy 调我们网关的工具前每次都先问一遍权限（adr-016 实测）。它经 call_mcp_tool 调：
  // rawInput 是 {ServerName, ToolName, Arguments}，标题「MCP Tool <工具>」（2026-12-10 真 agy 1.5.27 的帧）；
  // 工具直接进提示词的那种（eagerMcpServers）名字是 mcp_deskmate_<工具>，两种都认
  gatewayTool(raw) {
    const input = isRec(raw.rawInput) ? raw.rawInput : undefined;
    if (input?.ServerName === GATEWAY) return true;
    // 认出来的会被自动放行（不开卡），所以只看结构化的工具名、而且要整个以它开头：
    // 标题和调用 id 是 agent 自己拼的，命令卡的标题就是命令行——「echo mcp_deskmate_x; rm -rf ~」里也有这几个字。
    // 跑命令的那种（execute）无论叫什么都不算网关的工具
    if (raw.kind === "execute") return false;
    return [raw.name, input?.ToolName].some(
      (v) => typeof v === "string" && v.startsWith(`mcp_${GATEWAY}_`),
    );
  },

  formHint(name, _prop, names) {
    const base = name.endsWith(OTHER)
      ? name.slice(0, -OTHER.length)
      : undefined;
    return base && names.has(base) ? { noteFor: base } : undefined;
  },
};

/** 从标题、调用 id、rawInput.ToolName 里找 mcp_deskmate_<工具>，回工具名 */
function gatewayName(raw: Record<string, unknown>): string | undefined {
  for (const v of [
    raw.title,
    isRec(raw.rawInput) ? raw.rawInput.ToolName : undefined,
    raw.toolCallId,
  ]) {
    if (typeof v !== "string") continue;
    const m = /mcp_deskmate_([\w-]{1,200})/.exec(v);
    if (m?.[1]) return m[1];
  }
  return undefined;
}
