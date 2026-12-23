import type { ToolPatch } from "../../contract/chat/events.ts";
import type { FormHint } from "../../contract/chat/form.ts";
import { isRec } from "../../contract/chat/shape.ts";
import type { AgentId } from "../../contract/chat/views.ts";
import type { Command } from "../acp/process.ts";
import type { Access } from "../dispatch/access.ts";
import type { AgentIcon } from "./icon.ts";

export type Rec = Record<string, unknown>;

/**
 * 接一家 ACP agent 要写的全部东西（adr-017 补记 2026-12-04「ACP 收成一个接口」）：怎么起，和它在标准 ACP 之外的写法怎么读。
 * 内核（acp/、live、会话服务）只认这个接口，不认识任何一家的名字。
 *
 * 加一家（比如以后的 claude-acp）：
 * 1. `contract/chat/views.ts` 的 AGENT_IDS 加个 id；
 * 2. 照 codex.ts 写一个文件，只写它跟标准不一样的地方；
 * 3. 登记进 `agents/index.ts`（漏了 tsc 会报：表的类型是 Record<AgentId, …>）。
 *
 * 可选的项一样都不写也能用：内核按握手报的能力走标准 ACP（系统提示词用标准的 `systemPrompt`，
 * 没有就拼在第一句话前面；忙时再发话当成排队）。写了的是这家比标准多出来的本事，
 * 派子 agent 那一套（adr-026）靠它们拿到硬保证，不靠它们也跑得起来。
 */
export interface AgentAdapter extends Command {
  id: AgentId;
  /** 握手前、没装时显示的名字；握手后以 agent 自报的为准 */
  name: string;
  /** 图标在主人装的哪个 app 里（adr-019 §3）；没有就用通用图标 */
  icon?: AgentIcon;
  /**
   * 工具调用里这家自己的字段：命令行、输出、退出码。标准字段（title、kind、content、locations……）
   * 已经读进 patch，这里只补、只改这家特有的
   */
  tool?(raw: Rec, patch: ToolPatch): void;
  /**
   * 提问表单里每道题这家自己的提示：密码、哪个选项要补充文字、这一项是哪道题的补充文字。
   * 服务端写进题目的 `_meta.deskmate`，界面（contract/chat/form.ts）只读那个
   */
  /**
   * 这次工具调用是不是在调 Deskmate 自己的 MCP 网关：是的话这家 agent 自己发来的权限请求直接放行，
   * 由网关按主人在 MCP 页的设置把关（adr-016 补记）
   */
  gatewayTool?(raw: Rec): boolean;
  formHint?(
    name: string,
    prop: Rec,
    names: ReadonlySet<string>,
  ): FormHint | undefined;

  // —— 派子 agent 用的（adr-026）：都是可选的 ——

  /**
   * 一轮进行中再发一轮话，这家怎么处理（adr-026 §2.5）：queue 排在后面当下一轮，merge 并进当前这一轮。
   * 不写按 queue（标准没规定，保守的那种）
   */
  whenBusy?: "queue" | "merge";
  /** 一轮进行中插话的扩展方法（不是标准 ACP）：参数 `{sessionId, prompt}`，回 `{outcome}`。没有就不写 */
  steerMethod?: string;
  /** 追加系统提示词这家不走标准的 `systemPrompt` 字段时：回要放进 session/new、load、resume 的 `_meta` */
  systemPromptMeta?(text: string): Rec;
  /**
   * 不许用这家自带的子 agent 时（派活一律走 Deskmate，adr-026 §3.2），起进程要多带的环境变量。
   * base 是进程本来的环境：这家的开关和主人已有的设置要合并时从里面读
   */
  noNativeAgentsEnv?(
    base: Readonly<Record<string, string | undefined>>,
  ): Record<string, string>;
  /**
   * 同上，要挂进会话的额外目录：dir 是 Deskmate 留给这家的数据目录，适配把它要的文件写进去，回要挂的那个目录。
   * agent 握手没报「额外目录」能力时不会挂
   */
  noNativeAgentsDir?(dir: string): string;
  /**
   * 这家的权限模式（配置项里类别是 mode 的那一项的取值）是四档里的哪一档（adr-026 §3.5）。
   * 上级替下级放行时按它核；不写、认不出的模式按最低一档，放行就都要过主人
   */
  access?(mode: string): Access | undefined;
  /**
   * 反过来：四档里的一档换成这家的模式取值（外部管理者派活时按权限字段设，adr-036 §9.2）。
   * 这家没有那一档的回 undefined，由调用方退一档
   */
  modeFor?(tier: Access): string | undefined;
  /**
   * 这家有没有「只能看、看不用问」的权限模式（读文件、跑命令都在只读的沙箱里，不弹权限）：有就写它的取值。
   * 目标的验收角色优先用有这种模式的一家（adr-026 §3.14）：既改不了东西，又不用为每条 ls、cat 找人放行
   */
  readOnlyMode?: string;
  /**
   * 「用到 tokens 就压缩上下文」这家怎么设：起进程要多带的环境变量（base 同上，已有的设置要合并）。
   * 不写的，由 live 在发下一句话之前看用量，过了线先替主人发一次 `/compact`
   */
  compactEnv?(
    tokens: number,
    base: Readonly<Record<string, string | undefined>>,
  ): Record<string, string>;
  /** 压缩时这家自己不出工具卡：由 Deskmate 补一张，不然主人只看到它停了十几秒 */
  compactSilent?: boolean;
  /** 这次工具调用是不是在用这家自带的子 agent：硬开关漏了的，对话那一层凭它认出来 */
  nativeAgentCall?(raw: Rec): boolean;
}

/** 退出码：几家都放在 rawOutput.exit_code（不是 ACP 标准字段） */
export function rawExitCode(raw: Rec): number | undefined {
  const out = raw.rawOutput;
  return isRec(out) && typeof out.exit_code === "number"
    ? out.exit_code
    : undefined;
}
