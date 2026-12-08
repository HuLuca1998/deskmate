import type { ToolPatch } from "../../contract/chat/events.ts";
import type { FormHint } from "../../contract/chat/form.ts";
import { isRec } from "../../contract/chat/shape.ts";
import type { AgentId } from "../../contract/chat/views.ts";
import type { Command } from "../acp/process.ts";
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
}

/** 退出码：几家都放在 rawOutput.exit_code（不是 ACP 标准字段） */
export function rawExitCode(raw: Rec): number | undefined {
  const out = raw.rawOutput;
  return isRec(out) && typeof out.exit_code === "number"
    ? out.exit_code
    : undefined;
}
