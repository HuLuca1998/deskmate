import type { FormHint } from "../../contract/chat/form.ts";
import { isRec } from "../../contract/chat/shape.ts";
import { type AgentAdapter, type Rec, rawExitCode } from "./adapter.ts";

/**
 * Codex（codex-acp 2.13 实测，adr-002）：
 * - 命令行在标准的 `rawInput.command`；
 * - 命令输出不放 content，在 `_meta.terminal_output_delta.data` 一段段来（接在后面）；
 *   退出码在 `rawOutput.exit_code` 或 `_meta.terminal_exit.exit_code`；
 * - 提问表单的提示在 `_meta.codex`：isSecret、isOther（最后一项「None of the above」选了才要补充），
 *   补充文字是单独一题，`role: "user_note"` 加 `questionId` 指明是哪道题的。
 */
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
