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
  roles: "agents__roles",
  roleNew: "agents__role_new",
  rate: "agents__rate",
  plan: "agents__plan",
  pause: "agents__pause",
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
const ROLES: KernelTool = {
  name: T.roles,
  title: "Deskmate · List helper roles",
  description:
    "List the helper roles defined on this computer: each has a code, which agent and model it runs on, what it is meant for, how often it was used and its average score. Pick the role whose use_for fits the task.",
  inputSchema: object({}),
  annotations: READ,
};
const ROLE_NEW: KernelTool = {
  name: T.roleNew,
  title: "Deskmate · Create a helper role",
  description:
    "Create a new helper role for a kind of task when no existing role fits. It is saved for later reuse and the owner can edit it. Returns the role code to pass to agents__start.",
  inputSchema: object(
    {
      name: str("Short name, e.g. Test writer"),
      agent: { type: "string", enum: [...AGENT_IDS] },
      description: str("The role the helper should play, a few sentences"),
      use_for: {
        type: "array",
        items: { type: "string" },
        description: "Kinds of task this role is for",
      },
      options: {
        type: "object",
        description:
          "Optional agent settings by config id, e.g. model or reasoning effort; omit to use the agent's defaults",
      },
    },
    ["name", "agent", "description"],
  ),
  annotations: LOCAL,
};
const RATE: KernelTool = {
  name: T.rate,
  title: "Deskmate · Rate a helper",
  description:
    "Rate a helper you started once its work is finished. Score each dimension separately from 0 to 100, judging the result against the brief, not the effort; do not give the same number to every dimension by default, and use the whole range (50 is an acceptable result that needed fixing; 90+ only if you used it as delivered). Add the kind of task and a one-sentence reason. The owner uses these scores to decide which agent and model suit which task.",
  inputSchema: object(
    {
      id: str("Helper id"),
      dimensions: {
        type: "object",
        description:
          "correct: is the result right. complete: did it deliver everything the brief asked. on_brief: did it stay within the brief (no scope creep, no ignored constraints). efficient: how little rework and how few decisions it needed from you.",
        properties: {
          correct: { type: "integer", minimum: 0, maximum: 100 },
          complete: { type: "integer", minimum: 0, maximum: 100 },
          on_brief: { type: "integer", minimum: 0, maximum: 100 },
          efficient: { type: "integer", minimum: 0, maximum: 100 },
        },
      },
      score: {
        type: "integer",
        minimum: 0,
        maximum: 100,
        description:
          "Optional overall score; defaults to the mean of the dimensions",
      },
      task_type: str("Short label, e.g. code review"),
      reason: str("One sentence"),
    },
    ["id"],
  ),
  annotations: LOCAL,
};
const START: KernelTool = {
  name: T.start,
  title: "Deskmate · Start a helper agent",
  description:
    "Start another AI agent as your helper, in its own session in the same project. You must pass the code of a role (see agents__roles; create one with agents__role_new if none fits): the role decides which agent and model it runs on. Returns its id immediately and it works in the background. You will be notified automatically when it finishes or needs a decision, even after your turn ends: do not poll, and do not redo its work yourself. Give a complete, self-contained brief: goal, expected output, constraints, and how to verify.",
  inputSchema: object(
    {
      role: str("Code of the role to use"),
      task: str("Full self-contained brief for the helper"),
      step: str(
        "Optional: which step of your own plan this helper is doing, so the owner sees its progress under that step",
      ),
      workspace: {
        type: "string",
        enum: ["shared", "own"],
        description:
          "Where the helper works. shared (default): the same project directory as you. own: a separate git worktree on its own branch, so helpers that edit files in parallel do not collide; you merge its branch yourself when it reports.",
      },
    },
    ["role", "task"],
  ),
  annotations: LOCAL,
};
const PLAN: KernelTool = {
  name: T.plan,
  title: "Deskmate · Report your plan",
  description:
    "Report your plan and progress so the owner (and your lead, if you have one) can follow the work: the full list of steps each time, in order, each with a status. Call it once you have a plan and again whenever a step changes status.",
  inputSchema: object(
    {
      steps: {
        type: "array",
        items: {
          type: "object",
          properties: {
            text: { type: "string" },
            status: {
              type: "string",
              enum: ["pending", "in_progress", "completed"],
            },
          },
          required: ["text", "status"],
        },
      },
    },
    ["steps"],
  ),
  annotations: LOCAL,
};
const PAUSE: KernelTool = {
  name: T.pause,
  title: "Deskmate · Pause a helper",
  description:
    "Make a helper you started, and every helper under it, stop what it is doing right now without discarding it. Use this first when the direction changes, then tell it the new direction with agents__send (a paused helper continues when it gets a message). Its context is kept.",
  inputSchema: object({ id: str("Helper id") }, ["id"]),
  annotations: LOCAL,
};
const WAIT: KernelTool = {
  name: T.wait,
  title: "Deskmate · Wait for helpers",
  description:
    "You usually do NOT need this. After you delegate, just end your turn — Deskmate notifies you automatically when a helper finishes or needs a decision, even several turns later, and wakes you with a fresh turn. Prefer ending your turn over blocking here. Call this only when you have nothing else to do and want to block inline: it blocks until any helper you started finishes or needs a decision, or the timeout passes.",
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
  return canDelegate
    ? [
        ROLES,
        ROLE_NEW,
        LIST,
        START,
        WAIT,
        PEEK,
        SEND,
        PAUSE,
        ANSWER,
        RATE,
        STOP,
        PLAN,
      ]
    : [PLAN];
}

export const isKernelTool = (name: string) =>
  (Object.values(T) as string[]).includes(name);
