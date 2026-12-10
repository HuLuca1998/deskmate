import type {
  AskAnswer,
  AskContent,
  FormValue,
} from "../../contract/chat/events.ts";
import { PLAN_STATUSES, type PlanEntry } from "../../contract/chat/events.ts";
import { isRec } from "../../contract/chat/shape.ts";
import type { JobState } from "../../contract/chat/views.ts";

/**
 * 派活里两处纯的换算（adr-026 §3.5、§3.7）：一轮怎么结束的 → 这一路活的结果；
 * 上级用工具给的 decision → 下级那张卡的答复。
 */

const text = (v: unknown) => (typeof v === "string" ? v : undefined);

/** 一轮怎么结束的 → 这一路活的结果（adr-026 §3.7） */
export function jobOf(stop: string): JobState {
  if (stop === "end_turn") return "done";
  if (stop === "cancelled") return "stopped";
  if (stop === "max_tokens" || stop === "max_turn_requests") return "exhausted";
  return "failed";
}

/** 上级给的 decision → 这张卡的答复 */
export function answerOf(
  ask: AskContent,
  decision: unknown,
): AskAnswer | undefined {
  if (ask.kind === "permission") {
    const d = text(decision)?.trim().toLowerCase();
    if (!d) return undefined;
    const allow = d === "allow" || d === "yes" || d === "approve";
    const pick =
      ask.options.find((o) =>
        allow ? o.kind === "allow_once" : o.kind === "reject_once",
      ) ??
      ask.options.find((o) => o.kind.startsWith(allow ? "allow" : "reject"));
    // 这张卡没有「拒绝」的选项时，拒绝就是不答
    return pick ? { kind: "permission", optionId: pick.id } : undefined;
  }
  if (decision === undefined || decision === null || decision === "")
    return undefined;
  const props = isRec(ask.schema.properties) ? ask.schema.properties : {};
  const given = isRec(decision) ? decision : undefined;
  const said = given ? undefined : String(decision);
  const content: Record<string, FormValue> = {};
  for (const [name, prop] of Object.entries(props)) {
    const v = given ? given[name] : said;
    if (v === undefined || !isRec(prop)) continue;
    const options = Array.isArray(prop.oneOf) ? prop.oneOf.filter(isRec) : [];
    if (options.length > 0) {
      // 选项题：按值或按字面认；认不出的不填（留给「其他」那一题）
      const hit = options.find(
        (o) =>
          o.const === v ||
          String(o.title).toLowerCase() === String(v).toLowerCase(),
      );
      if (typeof hit?.const === "string") content[name] = hit.const;
    } else if (typeof v === "string" || typeof v === "number")
      content[name] = v;
    else if (typeof v === "boolean") content[name] = v;
  }
  return { kind: "form", action: "accept", content };
}

/** agent 报的计划（agents__plan 的 steps）→ 记录里的计划条目；不是一个清单回 undefined，坏的一条丢掉 */
export function planOf(steps: unknown): PlanEntry[] | undefined {
  if (!Array.isArray(steps)) return undefined;
  const out: PlanEntry[] = [];
  for (const raw of steps.slice(0, 200)) {
    if (!isRec(raw) || typeof raw.text !== "string" || !raw.text.trim())
      continue;
    out.push({
      content: raw.text.trim().slice(0, 4000),
      status: PLAN_STATUSES.find((x) => x === raw.status) ?? "pending",
    });
  }
  return out;
}
