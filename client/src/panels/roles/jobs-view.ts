import type { JobView, ManagerView } from "../../../../server/src/contract/jobs.ts";

/**
 * 「外部派遣」页的纯推导（adr-036）：活单排在哪、亮哪种状态点、多久、等着谁。
 * 界面和测试共用，不碰 React。
 */

export type Tone = "work" | "wait" | "ok" | "warn" | "bad" | "idle";

const LIVE = new Set(["starting", "running", "needs_input", "wrapping", "verifying"]);
export const isLive = (j: JobView) => LIVE.has(j.life);

/** 一路活现在该亮什么：在干、在等人、做完了、要留意、出了问题、空着 */
export function toneOf(j: JobView): Tone {
  if (j.asks.some((a) => !a.answer)) return "wait";
  if (j.life === "queued") return "wait";
  if (isLive(j)) return "work";
  switch (j.outcome) {
    case "done":
      return "ok";
    case "unverified":
    case "blocked":
    case "no_report":
    case "rejected":
      return "warn";
    case "failed":
    case "interrupted":
    case "stalled":
    case "timed_out":
      return "bad";
    default:
      return "idle";
  }
}

/** 状态的词条键：在干的看 life，停着的看上一轮怎么收的 */
export function stateKey(j: JobView): string {
  if (j.life === "idle" && j.outcome) return `dispatch:jobs.outcome.${j.outcome}`;
  return `dispatch:jobs.life.${j.life}`;
}

/** 排序：要人答的最前，在干的其次，再是排队的、停着的，关了的最后；同一档里新的在前 */
export function sortJobs(jobs: readonly JobView[]): JobView[] {
  const rank = (j: JobView) =>
    j.asks.some((a) => !a.answer) ? 0 : isLive(j) ? 1 : j.life === "queued" ? 2 : j.life === "closed" ? 4 : 3;
  return [...jobs].sort((a, b) => rank(a) - rank(b) || b.updatedAt - a.updatedAt);
}

/** 没答的请求 */
export const pendingAsks = (j: JobView) => j.asks.filter((a) => !a.answer);

/** 毫秒 → 「3 分」「1 时 05 分」「40 秒」 */
export function shortDuration(ms: number, t: (k: string, p?: Record<string, unknown>) => string): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return t("dispatch:jobs.dur.s", { n: s });
  const m = Math.floor(s / 60);
  if (m < 60) return t("dispatch:jobs.dur.m", { n: m });
  return t("dispatch:jobs.dur.hm", { h: Math.floor(m / 60), m: String(m % 60).padStart(2, "0") });
}

/** 一个连接下的活单（关了的默认不算） */
export function jobsOf(jobs: readonly JobView[], manager: string, withClosed = false): JobView[] {
  return jobs.filter((j) => j.manager === manager && (withClosed || j.life !== "closed"));
}

/** 连接多久没出现：管理者最近一次调工具是什么时候；没调过回 undefined */
export function lastSeen(m: ManagerView, now: number): number | undefined {
  return m.lastSeenAt ? now - m.lastSeenAt : undefined;
}

/** 数字输入：空的、不是整数的、超出范围的都不收 */
export function intIn(raw: string, lo: number, hi: number): number | undefined {
  if (!/^\d+$/.test(raw.trim())) return undefined;
  const n = Number(raw.trim());
  return n >= lo && n <= hi ? n : undefined;
}

/**
 * 排队在等什么：server 写给管理者的是英文短语（slots (2 running)、agent:codex (6 running)、pool:browser (2/2 in use)、
 * lock:acct (held by x)、numbered:testdb (all in use)、load (…)、memory (…)、agent:codex unavailable (auth)），换成词条
 */
export function waitingWords(raw: string, t: (k: string, p?: Record<string, unknown>) => string): string {
  const m = /^(\w+)(?::([^\s(]+))?(?:\s+unavailable)?\s*(?:\((.*)\))?$/.exec(raw.trim());
  if (!m) return raw;
  const [, kind = "", name = "", detail = ""] = m;
  // 只取细节里的数（2 running → 2，2/2 in use → 2/2，6.1 on 12 cores → 6.1、12），人名、原因原样
  const nums = detail.match(/\d+(?:[./]\d+)?/g) ?? [];
  const p = { name, detail, n: nums[0] ?? "", m: nums[1] ?? "", who: detail.replace(/^held by\s+/, "") };
  if (/\bunavailable\b/.test(raw)) return t("dispatch:jobs.wait.down", p);
  const known = ["slots", "agent", "pool", "lock", "numbered", "load", "memory"];
  return known.includes(kind) ? t(`dispatch:jobs.wait.${kind}`, p) : raw;
}
