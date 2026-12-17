import type { ToolEffect } from "../contract/mcp.ts";
import type { ToolResult } from "./downstream.ts";
import { errorResult } from "./plugin-tools.ts";

/** 要主人点头的一次工具调用：卡片上显示的那几样 */
export interface ToolAsk {
  title: string;
  effect: ToolEffect;
  args: unknown;
  /** 插件要求永远每次问：卡片不给「总是允许」（adr-032 §3.1） */
  noAlways?: boolean;
}
export type ToolAnswer = "once" | "always" | "deny" | "timeout";
export type AskOwner = (
  token: string,
  tool: ToolAsk,
) => Promise<ToolAnswer | undefined>;

/**
 * 工具没设成「直接用」：在调用它的那个对话里就地问主人（product.md 第 107 条）。
 * 放行回 once / always；没放行回一句给 agent 的话（不是从对话来的挂载没处问，照旧让主人去设置里放行）。
 */
export async function approve(
  ask: AskOwner | undefined,
  token: string,
  name: string,
  tool: ToolAsk,
): Promise<"once" | "always" | ToolResult> {
  const answer = await ask?.(token, tool);
  if (answer === "once" || answer === "always") return answer;
  if (answer === "timeout")
    return errorResult(
      `The owner has not answered the approval request for ${name} yet. Do not retry now; tell the owner it is waiting for them in the chat.`,
    );
  if (answer === "deny")
    return errorResult(
      `The owner declined to let you use ${name}. Do not retry it or work around it with another tool; ask the owner what they want instead.`,
    );
  return errorResult(
    `Tool ${name} needs the Deskmate owner's approval. Ask the owner to set it to "use directly" in Deskmate's MCP page, then try again.`,
  );
}
