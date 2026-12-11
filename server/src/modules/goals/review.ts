import { defuse } from "../../chat/dispatch/text.ts";
import type { Goal, Verdict } from "../../contract/chat/goal.ts";
import { isRec } from "../../contract/chat/shape.ts";

/**
 * 目标的第三道（adr-026 §3.14）：一个验收角色来判。它只拿到目标、完成标准、主 agent 举的证和 Deskmate 跑的检查结果，
 * 自己去项目里看现状；不看主 agent 的过程。逐条判过、不过、判断不了，写理由。给模型看的字用英文。
 */

export function reviewPrompt(g: Goal): string {
  const items = g.criteria
    .map((c) => {
      const check = g.checks.find((k) => k.id === c.id);
      const proof = c.command
        ? `Deskmate ran \`${c.command}\`: ${check?.ok ? "exit 0" : "failed"}`
        : `the working agent's evidence: ${defuse(g.evidence[c.id] ?? "(none)")}`;
      return `- [${c.id}] ${defuse(c.text)}\n  ${proof}`;
    })
    .join("\n");
  return [
    "You are an independent acceptance reviewer. Another agent worked on the goal below in this project and claims it is complete. Decide, criterion by criterion, whether the CURRENT state of the project really meets it.",
    `Objective (the owner's words):\n${defuse(g.objective)}`,
    `Criteria and the proof offered:\n${items}`,
    "Rules: inspect the project yourself (read files, look at the changes, run read-only commands). Do not modify anything. Do not trust the claims above without checking; the evidence only tells you where to look. Judge the objective as the owner wrote it, not a narrower or easier version. If you cannot determine a criterion, say so instead of guessing.",
    'Finish with exactly one JSON object on its own, and nothing after it: {"verdicts":[{"id":"<criterion id>","pass":true|false|null,"reason":"<one or two sentences>"}]} — use null for pass when you cannot determine.',
  ].join("\n\n");
}

/**
 * 从验收角色的最后一段话里读出逐条的判定：取最后一个含 verdicts 的 JSON 对象。
 * 读不出来回 undefined（当成「没验成」，不拦也不放）；没提到的条目算判断不了
 */
export function readVerdicts(reply: string, g: Goal): Verdict[] | undefined {
  const ids = g.criteria.map((c) => c.id);
  for (
    let at = reply.lastIndexOf('{"verdicts"');
    at >= 0;
    at = at === 0 ? -1 : reply.lastIndexOf('{"verdicts"', at - 1)
  ) {
    const parsed = firstObject(reply.slice(at));
    if (!isRec(parsed) || !Array.isArray(parsed.verdicts)) continue;
    const given = parsed.verdicts.filter(isRec);
    return ids.map((id) => {
      const v = given.find((x) => x.id === id);
      const reason =
        typeof v?.reason === "string" ? v.reason.trim().slice(0, 1000) : "";
      return typeof v?.pass === "boolean"
        ? { id, pass: v.pass, reason }
        : { id, reason };
    });
  }
  return undefined;
}

/** 从一段以 { 开头的字里切出第一个完整的 JSON 对象 */
function firstObject(text: string): unknown {
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === "\\") i++;
      else if (ch === '"') quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) {
      try {
        return JSON.parse(text.slice(0, i + 1));
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}
