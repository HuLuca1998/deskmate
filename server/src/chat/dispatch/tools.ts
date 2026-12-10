import { AGENT_IDS } from "../../contract/chat/views.ts";

/**
 * 派活的工具面（adr-026 §3.3）：内核自己的一行，经 MCP 网关给 agent。
 * 名字不能和各家内部的工具撞（acpp 踩过：叫 spawn_agent 会被 codex 路由进它自己的实现），所以都带 agents__ 前缀。
 * 标注写全：只读的标只读，其余标「无破坏性、不碰外部」，codex 才不会每次先审几秒（adr-026 §2.4）。
 */

export interface KernelTool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: Record<string, boolean>;
}

const READ = { readOnlyHint: true, openWorldHint: false };
const LOCAL = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: false,
};
const str = (description: string) => ({ type: "string", description });
const object = (
  properties: Record<string, unknown>,
  required: string[] = [],
) => ({ type: "object", properties, required });

export const SEND_MODES = ["queue", "steer", "interrupt"] as const;
export type SendMode = (typeof SEND_MODES)[number];

export const T = {
  list: "agents__list",
  start: "agents__start",
  wait: "agents__wait",
  peek: "agents__peek",
  send: "agents__send",
  answer: "agents__answer",
  stop: "agents__stop",
} as const;

const LIST: KernelTool = {
  name: T.list,
  title: "Deskmate · List agents",
  description:
    "List the AI agents installed on this computer that you can start as helpers.",
  inputSchema: object({}),
  annotations: READ,
};
const START: KernelTool = {
  name: T.start,
  title: "Deskmate · Start a helper agent",
  description:
    "Start another AI agent as your helper, in its own session in the same project. Returns its id immediately and it works in the background. You will be notified automatically when it finishes or needs a decision, even after your turn ends: do not poll, and do not redo its work yourself. Give a complete, self-contained brief: goal, expected output, constraints, and how to verify.",
  inputSchema: object(
    {
      agent: { type: "string", enum: [...AGENT_IDS] },
      task: str("Full self-contained brief for the helper"),
      role: str("Optional role for the helper, one or two sentences"),
    },
    ["agent", "task"],
  ),
  annotations: LOCAL,
};
const WAIT: KernelTool = {
  name: T.wait,
  title: "Deskmate · Wait for helpers",
  description:
    "Block until any helper you started finishes or needs a decision, or the timeout passes. Optional: if you end your turn instead, Deskmate wakes you with the same events.",
  inputSchema: object({
    timeout_s: { type: "number", description: "Seconds to wait, at most 90" },
  }),
  annotations: READ,
};
const PEEK: KernelTool = {
  name: T.peek,
  title: "Deskmate · Look at a helper",
  description:
    "See how a helper you started is doing right now: whether it is working, its latest message, and context usage.",
  inputSchema: object({ id: str("Helper id") }, ["id"]),
  annotations: READ,
};
const SEND: KernelTool = {
  name: T.send,
  title: "Deskmate · Message a helper",
  description:
    "Send a message to a helper you started: a follow-up task when it is idle, or a change while it is working. mode when it is busy: queue = deliver after its current turn (default); steer = inject into its current turn without stopping it (falls back to queue if that agent cannot be steered); interrupt = cancel what it is doing now and continue with this message.",
  inputSchema: object(
    {
      id: str("Helper id"),
      message: str("What to tell the helper"),
      mode: { type: "string", enum: [...SEND_MODES] },
    },
    ["id", "message"],
  ),
  annotations: LOCAL,
};
const ANSWER: KernelTool = {
  name: T.answer,
  title: "Deskmate · Answer a helper",
  description:
    "Answer a helper's pending permission request or question (request_id comes from a needs_decision or needs_answer event). For a permission request, decision is allow or deny. For a question, decision is the chosen option or free text.",
  inputSchema: object(
    { request_id: str("From the event"), decision: str("Your answer") },
    ["request_id", "decision"],
  ),
  annotations: LOCAL,
};
const STOP: KernelTool = {
  name: T.stop,
  title: "Deskmate · Stop a helper",
  description:
    "Stop a helper you started, together with any helpers it started. Use when its work is no longer wanted.",
  inputSchema: object({ id: str("Helper id") }, ["id"]),
  annotations: LOCAL,
};

/** 一个对话拿得到的派活工具：到层数上限的没有「启动」；没派过人的照样全给（清单固定，agent 的缓存不抖） */
export function kernelTools(canDelegate: boolean): KernelTool[] {
  return canDelegate ? [LIST, START, WAIT, PEEK, SEND, ANSWER, STOP] : [];
}

export const isKernelTool = (name: string) =>
  (Object.values(T) as string[]).includes(name);
