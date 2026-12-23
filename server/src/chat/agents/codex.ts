import type { FormHint } from "../../contract/chat/form.ts";
import { isRec } from "../../contract/chat/shape.ts";
import type { Access } from "../dispatch/access.ts";
import { type AgentAdapter, type Rec, rawExitCode } from "./adapter.ts";

/**
 * Codex（codex-acp 2.13 实测，adr-002）：
 * - 命令行在标准的 `rawInput.command`；
 * - 命令输出不放 content，在 `_meta.terminal_output_delta.data` 一段段来（接在后面）；
 *   退出码在 `rawOutput.exit_code` 或 `_meta.terminal_exit.exit_code`；
 * - 提问表单的提示在 `_meta.codex`：isSecret、isOther（最后一项「None of the above」选了才要补充），
 *   补充文字是单独一题，`role: "user_note"` 加 `questionId` 指明是哪道题的。
 *
 * 派子 agent（adr-026 §2，codex-acp 2.13 实测）：
 * - 忙时再发一轮话是排队；插话用 `_session/steering`；
 * - 自带的子 agent 用 `CODEX_CONFIG` 里的 `agents.enabled=false` 关掉（`features.multi_agent` 关不掉：版本由模型目录定）；
 * - 没关掉时派出的那张卡是「Start subagent …」，rawInput 里 `activityKind: "started"` 加线程 id。
 */
const CODEX_ACCESS: Record<string, Access | undefined> = {
  "read-only": "ask",
  "workspace-write": "edit",
  agent: "auto",
  "agent-full-access": "full",
};

/** 主人自己设过 CODEX_CONFIG 的：只加我们那一项，别的原样留着；读不懂就当没设过 */
function codexConfig(base: Readonly<Record<string, string | undefined>>): Rec {
  try {
    const have: unknown = JSON.parse(base.CODEX_CONFIG ?? "{}");
    return isRec(have) ? have : {};
  } catch {
    return {};
  }
}

export const codex: AgentAdapter = {
  id: "codex",
  name: "Codex",
  command: "codex-acp",
  args: [],
  // codex 命令行不带图标，用 ChatGPT 桌面版菜单栏的那个
  icon: {
    app: "ChatGPT.app",
    file: "Contents/Resources/chatgptTemplate@2x.png",
  },

  whenBusy: "queue",
  steerMethod: "_session/steering",

  // 0.177 实测：用到这条线它自己压，一轮当中也压
  compactEnv: (tokens, base) => ({
    CODEX_CONFIG: JSON.stringify({
      ...codexConfig(base),
      model_auto_compact_token_limit: tokens,
    }),
  }),

  noNativeAgentsEnv(base) {
    const config = codexConfig(base);
    const agents = isRec(config.agents) ? config.agents : {};
    return {
      CODEX_CONFIG: JSON.stringify({
        ...config,
        agents: { ...agents, enabled: false },
      }),
    };
  },

  // 2.13 实测的四个模式；plan 之类是另一项（collaboration_mode），不在这里
  access: (mode) => CODEX_ACCESS[mode],
  modeFor: (tier) =>
    Object.entries(CODEX_ACCESS).find(([, a]) => a === tier)?.[0],
  readOnlyMode: "read-only",

  nativeAgentCall(raw) {
    const input = isRec(raw.rawInput) ? raw.rawInput : undefined;
    return (
      input?.activityKind === "started" &&
      typeof input.agentThreadId === "string"
    );
  },

  tool(raw, p) {
    const exit = rawExitCode(raw);
    if (exit !== undefined) p.exit = exit;
    const meta = isRec(raw._meta) ? raw._meta : undefined;
    if (!meta) return;
    const delta = isRec(meta.terminal_output_delta)
      ? meta.terminal_output_delta.data
      : undefined;
    if (typeof delta === "string" && delta) p.append = delta;
    const end = isRec(meta.terminal_exit)
      ? meta.terminal_exit.exit_code
      : undefined;
    if (typeof end === "number") p.exit = end;
  },

  formHint(_name, prop, names) {
    const meta: Rec | undefined =
      isRec(prop._meta) && isRec(prop._meta.codex)
        ? prop._meta.codex
        : undefined;
    if (!meta) return undefined;
    const hint: FormHint = {};
    if (meta.isSecret === true) hint.secret = true;
    if (meta.isOther === true) hint.otherIsLast = true;
    if (
      meta.role === "user_note" &&
      typeof meta.questionId === "string" &&
      names.has(meta.questionId)
    )
      hint.noteFor = meta.questionId;
    return hint;
  },
};
