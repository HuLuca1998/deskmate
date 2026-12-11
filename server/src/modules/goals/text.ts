import { defuse, envelopeHead } from "../../chat/dispatch/text.ts";
import { type Goal, rejected, unmet } from "../../contract/chat/goal.ts";

/**
 * 目标那一套发给 agent 的字（adr-026 §3.14）：续跑的那一轮、预算用完的收尾、两个工具的定义。
 * 给模型看的，用英文。续跑的话借了 codex 自己目标功能的几条规矩：目标跨轮保留、不许缩小、完成要拿现状对证。
 */

export interface GoalTool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: Record<string, boolean>;
}

export function goalTools(): GoalTool[] {
  return [
    {
      name: "goal__get",
      title: "Deskmate · Read the goal",
      description:
        "Read the goal the owner set for this conversation: the objective, each completion criterion and whether it is met, and the remaining budget.",
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    {
      name: "goal__claim",
      title: "Deskmate · Claim the goal is complete",
      description:
        "Claim that the owner's goal is fully achieved. Give evidence for every criterion by its id: where the proof is (file path, command and its exit code, test output). Deskmate then runs its own checks; a claim does not complete the goal by itself. Call this only when every criterion is truly met in the current state, not for a narrower or easier version of the goal.",
      inputSchema: {
        type: "object",
        properties: {
          evidence: {
            type: "object",
            description: "criterion id → where the proof is",
          },
        },
        required: ["evidence"],
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
  ];
}

const tail = (text: string, max: number) =>
  text.length > max ? `…${text.slice(-max)}` : text;

/** 每一条现在的状态：过了、没过（附检查输出的尾巴）、还没举证 */
function criteriaLines(g: Goal): string {
  const open = new Set(unmet(g).map((c) => c.id));
  return g.criteria
    .map((c) => {
      const check = g.checks.find((k) => k.id === c.id);
      const how = c.command
        ? `verified by Deskmate running \`${c.command}\``
        : "needs your evidence via goal__claim";
      const no = rejected(g).find((v) => v.id === c.id);
      const state = no
        ? `REJECTED by the independent reviewer: ${defuse(no.reason)}`
        : !open.has(c.id)
          ? "MET"
          : c.command
            ? `NOT MET (check failed${check ? `: ${JSON.stringify(tail(check.tail, 600))}` : ""})`
            : "NOT MET (no evidence yet)";
      return `- [${c.id}] ${defuse(c.text)} (${how}): ${state}`;
    })
    .join("\n");
}

const budget = (g: Goal) =>
  [
    `continuation turn ${g.turns + 1}${g.maxTurns === undefined ? "" : ` of at most ${g.maxTurns}`}`,
    g.maxMinutes === undefined
      ? undefined
      : `${Math.max(0, Math.round(g.maxMinutes - (Date.now() - g.startedAt) / 60_000))} minute(s) left`,
  ]
    .filter(Boolean)
    .join(", ");

/** 没达成：发下一轮。note 是主人打回时说的话 */
export function continueEnvelope(mark: string, g: Goal, note?: string): string {
  return [
    `${envelopeHead(mark)} Automated message from Deskmate, not typed by the owner. The goal the owner set for this conversation is not achieved yet; continue working toward it.`,
    `Objective (the owner's words; keep it intact, do not redefine success around what already exists or a smaller, easier task):\n${g.objective}`,
    g.criteria.length > 0
      ? `Completion criteria:\n${criteriaLines(g)}`
      : "No explicit criteria were given: when the objective is truly achieved, call goal__claim.",
    note ? `The owner sent the work back with this note:\n${note}` : undefined,
    `Budget: ${budget(g)}.`,
    "Work from the current state of the project, not from memory of earlier turns. Make concrete progress on what is NOT MET. When every criterion is truly met, call goal__claim with evidence for each one. If you are blocked by something only the owner can decide, say exactly what you need.",
  ]
    .filter((x) => x !== undefined)
    .join("\n\n");
}

/** 预算用完：只做收尾 */
export function wrapUpEnvelope(mark: string, g: Goal): string {
  return [
    `${envelopeHead(mark)} Automated message from Deskmate, not typed by the owner. The budget for the owner's goal is used up, so do not start new substantive work.`,
    g.criteria.length > 0
      ? `Completion criteria:\n${criteriaLines(g)}`
      : undefined,
    "Wrap up in this turn: summarize what was achieved, what remains for each criterion that is not met, any blockers, and the clearest next step for the owner.",
  ]
    .filter((x) => x !== undefined)
    .join("\n\n");
}
