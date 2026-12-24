import type { AskContent } from "../../contract/chat/events.ts";
import { keepTail, LIMITS } from "../../contract/chat/events.ts";
import type { Settled } from "../owner/service.ts";

/**
 * 网关上的工具没设成「直接用」时，在调用它的那个对话里开给主人的那张卡（product.md 第 107 条）：
 * 卡长什么样、主人的答复换成网关认的哪一种。
 */

export interface GatewayTool {
  title: string;
  effect: "read" | "local" | "outward";
  args: unknown;
  /** 插件要求永远每次问：卡上不给「总是允许」（adr-032 §3.1） */
  noAlways?: boolean;
}

export type ToolAnswer = "once" | "always" | "deny" | "timeout";

export function toolAsk(
  tool: GatewayTool,
): Extract<AskContent, { kind: "permission" }> {
  return {
    kind: "permission",
    title: tool.title.slice(0, LIMITS.title),
    toolKind: tool.effect === "read" ? "read" : "other",
    input: keepTail(JSON.stringify(tool.args ?? {}), LIMITS.input),
    options: [
      { id: "once", name: "Allow once", kind: "allow_once" },
      ...(tool.noAlways
        ? []
        : [
            {
              id: "always",
              name: "Always allow",
              kind: "allow_always" as const,
            },
          ]),
      { id: "deny", name: "Reject", kind: "reject_once" },
    ],
  };
}

/** 没答上（过期、取消）不算放行；卡上没给「总是允许」时，答了它也不认 */
export function toolAnswer(got: Settled, noAlways: boolean): ToolAnswer {
  if (got.state !== "answered")
    return got.state === "cancelled" ? "timeout" : "deny";
  return got.answer.kind === "permission" &&
    (got.answer.optionId === "once" ||
      (got.answer.optionId === "always" && !noAlways))
    ? got.answer.optionId
    : "deny";
}
