/**
 * 对话里 Deskmate 自动发给 agent 的通知（notice 事件，adr-026 §3.8）解析：
 * 原文是给模型看的英文信封长文；默认收起只露一行来由，展开看原文。纯函数，便于单测。
 */

export type NoticeSummary =
  | { source: "lead"; kind: "leadTask"; preview: string }
  | { source: "system"; kind: "helperEvents"; count: number }
  | { source: "system"; kind: "ratePrompt" }
  | { source: "system"; kind: "nativeBlocked" }
  | { source: "system"; kind: "goalContinue" }
  | { source: "system"; kind: "goalWrapUp" }
  | { source: "system"; kind: "spinStopped" }
  | { source: "system"; kind: "archived" }
  | { source: "lead" | "system"; kind: "generic"; preview: string };

const ENVELOPE_PREFIX = /^\[Deskmate notice #[^\]]+\]\s*/;
const LEAD_HEADER = /^From your lead agent\b[^\n]*:\s*/i;
const AUTO_HEADER = /^Automated message from Deskmate,\s*not typed by the owner\.\s*/i;

function firstLine(text: string, max = 96): string {
  const line =
    text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean) ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

export function parseNotice(raw: string, from?: string): NoticeSummary {
  const stripped = raw.trim().replace(ENVELOPE_PREFIX, "");

  if (LEAD_HEADER.test(stripped)) {
    const body = stripped.replace(LEAD_HEADER, "").trim();
    return { source: "lead", kind: "leadTask", preview: firstLine(body) };
  }

  const afterAuto = stripped.replace(AUTO_HEADER, "").trim();

  const woken = /woken because of (\d+) event/i.exec(afterAuto);
  if (woken) {
    return { source: "system", kind: "helperEvents", count: Math.max(1, Number(woken[1])) };
  }
  if (/being archived/i.test(afterAuto) && /agents__rate/i.test(afterAuto)) {
    return { source: "system", kind: "ratePrompt" };
  }
  if (/built-in sub-agent/i.test(afterAuto)) {
    return { source: "system", kind: "nativeBlocked" };
  }
  if (/goal the owner set for this conversation is not achieved yet/i.test(afterAuto)) {
    return { source: "system", kind: "goalContinue" };
  }
  if (/budget for the owner's goal is used up/i.test(afterAuto)) {
    return { source: "system", kind: "goalWrapUp" };
  }
  if (/Deskmate stopped|repeated \d+ times|polling/i.test(afterAuto)) {
    return { source: "system", kind: "spinStopped" };
  }
  if (/was archived|worktree/i.test(afterAuto)) {
    return { source: "system", kind: "archived" };
  }

  return {
    source: from ? "lead" : "system",
    kind: "generic",
    preview: firstLine(afterAuto || stripped || raw),
  };
}

/** 截断后只剩下信封头的子对话标题（后端按首句前 80 字起标题时会出现） */
const ENVELOPE_ONLY =
  /^(?:From your lead agent(?:\s*\(session[^)]*\)?)?(?:,\s*not typed by the owner)?:?|Automated message from Deskmate(?:,\s*not typed by the owner\.?)?)\s*$/i;

/**
 * 清理子对话标题：后端按首句前 80 字自动命名时常会把 `[Deskmate notice #...] From your lead agent...` 带进标题；
 * 这里剥掉信封前缀，若剥完没有正文则退回 step → role → latest 首行，让任务面板、页签与对话顶栏一眼可读。
 */
export function cleanSessionTitle(title: string, fallback?: { step?: string; role?: string; latest?: string }): string {
  const trimmed = title.trim();
  if (!ENVELOPE_PREFIX.test(trimmed)) return trimmed;
  const body = trimmed.replace(ENVELOPE_PREFIX, "").replace(LEAD_HEADER, "").replace(AUTO_HEADER, "").trim();
  if (body && !ENVELOPE_ONLY.test(body)) return firstLine(body, 120);
  if (fallback?.step?.trim()) return fallback.step.trim();
  if (fallback?.latest?.trim()) return firstLine(fallback.latest, 120);
  if (fallback?.role?.trim()) return fallback.role.trim();
  return trimmed;
}
