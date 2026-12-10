import { keepTail, LIMITS } from "../../contract/chat/events.ts";
import { isRec } from "../../contract/chat/shape.ts";
import { type AgentAdapter, rawExitCode } from "./adapter.ts";

const OTHER = "_other";

/**
 * Antigravity（agy 1.5 实测，adr-002）：
 * - 命令行在 `rawInput.CommandLine`（不是标准的 command）；
 * - 输出和退出码在 `rawOutput: {output, exit_code}`，content 里没有；
 * - 提问表单里「其他」的补充文字是单独一题，名字是 `<题>_other`，一直能填。
 */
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

  tool(raw, p) {
    const line = isRec(raw.rawInput) ? raw.rawInput.CommandLine : undefined;
    if (typeof line === "string") p.input = line.slice(0, LIMITS.input);
    const out = isRec(raw.rawOutput) ? raw.rawOutput.output : undefined;
    if (typeof out === "string" && p.output === undefined)
      p.output = keepTail(out, LIMITS.output);
    const exit = rawExitCode(raw);
    if (exit !== undefined) p.exit = exit;
    // 我们网关的工具：agy 叫它 mcp_deskmate_<工具>；参数落在哪还没实测，只按名字配对（adr-027 §5）
    const name = gatewayName(raw);
    if (name) {
      p.kind = "mcp";
      p.mcp = { server: "deskmate", tool: name };
    }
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
