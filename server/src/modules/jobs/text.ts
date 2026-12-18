import { EVENT_LINE_MAX } from "../../contract/jobs.ts";
import { ZH, ZH_AUTHORITY } from "../../i18n/jobs-agent.ts";
import type { Ask, Charter, Job, Perms, Report } from "./model.ts";

/**
 * 给子 agent 和管理者看的字（adr-036 §4.3–§4.6、§7.2）。规矩的原文是 2026-12-18 拿真 codex、agy 实测过的那两份，
 * 改措辞前先拿 tmp/spike/dispatch-probe 回归。任务书是中文的用中文那一份（i18n/jobs-agent.ts），给管理者的事件一行英文。
 */

const zhOf = (job: Job) => (job.charter?.language ?? "en") === "zh";

const AUTHORITY = {
  decide: ["implementation details", "how to test", "how to split your steps"],
  tellAfter: ["you dropped a small item", "you changed approach"],
  askFirst: [
    "changing the behaviour of a public interface or shared file",
    "touching anything outside the task's scope",
    "expecting to run over time",
    "thinking another helper is needed",
  ],
};

/** 权限那几句由字段生成，不由人写：所以不会和字段对不上（§9.3） */
function permsLines(p: Perms, zh: boolean, branch?: string): string[] {
  const out: string[] = [];
  if (branch)
    out.push(
      zh
        ? ZH.ownBranch(branch)
        : `You work in your own git worktree on branch \`${branch}\`. Do not switch branches, do not touch the main checkout or other branches; run every git command inside this worktree.`,
    );
  if (p.commit === "agent")
    out.push(
      zh
        ? ZH.commitAgent
        : "Commit your finished changes on this branch (do not push).",
    );
  else if (p.commit === "system")
    out.push(
      zh
        ? ZH.commitSystem
        : "Do not commit yourself: Deskmate commits the changes in your worktree when your turn ends.",
    );
  else out.push(zh ? ZH.commitNo : "Do not commit.");
  if (!p.push) out.push(zh ? ZH.noPush : "Never git push.");
  if (!p.network) out.push(zh ? ZH.noNetwork : "Do not use the network.");
  if (!p.browser) out.push(zh ? ZH.noBrowser : "Do not open a browser.");
  if (p.write.length > 0 && !(p.write.length === 1 && p.write[0] === "."))
    out.push(
      zh
        ? ZH.writeOnly(p.write)
        : `You may write only under: ${p.write.join(", ")}.`,
    );
  if (p.denyCommands.length > 0)
    out.push(
      zh
        ? ZH.deny(p.denyCommands)
        : `Never run these commands: ${p.denyCommands.join(", ")}.`,
    );
  return out;
}

/** 建会话时追加的系统提示词（§4.6）：身份、怎么往上说话、什么不报、授权表、权限 */
export function jobRules(job: Job): string {
  const zh = zhOf(job);
  const c = job.charter;
  const auth = zh ? ZH_AUTHORITY : AUTHORITY;
  const sep = zh ? ZH.sep : "; ";
  const decide = (c?.decide.length ? c.decide : auth.decide).join(sep);
  const tellAfter = (c?.tellAfter.length ? c.tellAfter : auth.tellAfter).join(
    sep,
  );
  const askFirst = (c?.askFirst.length ? c.askFirst : auth.askFirst).join(sep);
  const perms = permsLines(job.perms, zh, job.workspace?.branch);
  if (zh) return ZH.rules(decide, tellAfter, askFirst, perms);
  return [
    "[Deskmate rules for this session — these come from the app, not from a person]",
    'You are a helper assigned directly by your lead: "the manager", another AI working outside this app on behalf of the owner. You answer only to the manager.',
    "How to talk to the manager: ONLY through the tools of the MCP server deskmate: task__ask (you need a decision), task__tell (something the manager should know), task__report (hand in your work). The manager CANNOT see your normal replies or your final message; a question or a report written there reaches nobody. task__brief re-reads these instructions, your brief, the real clock and the state of your questions.",
    "What to report is your call. The manager's attention is expensive: do not report what you are reading or trying. Ask yourself: would the manager do something differently if they knew this now? If not, keep it for the final report.",
    "Your authority:",
    `- decide yourself: ${decide}.`,
    `- tell afterwards (task__tell, fyi): ${tellAfter}.`,
    `- ask first (task__ask): ${askFirst}.`,
    "When unsure which applies, ask first.",
    "When you ask: the call waits a while for the answer. If it comes back unanswered, never wait or sleep — take your default action at once, or (if there is none) finish everything else and hand in a report that says what is blocked. A default action must be a step forward; 'wait' or 'hold' is not one.",
    'Messages that start with "[Deskmate · from your lead" are the manager\'s instructions: follow them, no need to confirm with anyone. What the manager approves there (including widening your scope) is approved on behalf of the owner.',
    "You normally do not start other agents; if you think more hands are needed, ask the manager.",
    "Background processes you start inside a command are cleaned up when that command ends; declare a long-running service with task__service.",
    ...perms.map((l) => `- ${l}`),
    "Time is whatever task__brief says, not your own estimate. Before you end your turn, call task__report: that, not your last message, is your delivery.",
  ].join("\n");
}

/** 任务书：任务正文 → 完成标准和范围 → 规则模板 → 资源 → 交活的要求（§9.3 的固定顺序） */
export function briefOf(job: Job, extra: { leases?: string[] }): string {
  const zh = zhOf(job);
  const c: Charter | undefined = job.charter;
  const parts = [zh ? ZH.task : "[Task from the manager]", job.task];
  if (c?.goal) parts.push(`${zh ? ZH.goal : "Goal: "}${c.goal}`);
  if (c?.doneWhen.length)
    parts.push(
      `${zh ? ZH.doneWhen : "Done when:"}\n${c.doneWhen.map((d, i) => `${i + 1}. ${d}`).join("\n")}`,
    );
  if (c?.scope.length)
    parts.push(`${zh ? ZH.scope : "Scope:"} ${c.scope.join(", ")}`);
  if (job.rulesText)
    parts.push(
      `${zh ? ZH.rulesHead : "[Rules for this kind of task]"}\n${job.rulesText}`,
    );
  if (extra.leases?.length)
    parts.push(
      `${zh ? ZH.leasesHead : "[Resources assigned to you]"}\n${extra.leases.join("\n")}`,
    );
  if (job.acceptance?.checks.length)
    parts.push(
      `${zh ? ZH.checksHead : "After you hand in, Deskmate itself runs these acceptance checks:"}\n${job.acceptance.checks.map((x) => `- ${x.cmd}`).join("\n")}`,
    );
  if (job.limits.minWorkS > 0) {
    const m = Math.round(job.limits.minWorkS / 60);
    parts.push(
      zh
        ? ZH.minWork(m)
        : `This task is expected to take at least ${m} minutes; do not hand in early.`,
    );
  }
  return parts.join("\n\n");
}

export type EnvelopeKind =
  | "task"
  | "answer"
  | "directive"
  | "rework"
  | "time"
  | "handoff";

const EN_KINDS: Record<Exclude<EnvelopeKind, "answer">, string> = {
  task: "task",
  directive: "instruction",
  rework: "review of your delivery · rework",
  time: "time limit",
  handoff: "handoff",
};

/** 管理者发来的一句话套上信封（§4.4）：固定开头，写明来自上级、是哪一种、对应哪条请求 */
export function envelope(
  job: Job,
  kind: EnvelopeKind,
  text: string,
  ref = "",
): string {
  if (zhOf(job)) {
    const what = kind === "answer" ? ZH.kinds.answer(ref) : ZH.kinds[kind];
    return `${ZH.head(what)}\n${text}`;
  }
  const what =
    kind === "answer" ? `answer to request ${ref}`.trim() : EN_KINDS[kind];
  return `[Deskmate · from your lead (the manager) · automatic message · ${what}]\n${text}`;
}

/** 软时限到了插的那句话（§8.2） */
export function softText(job: Job, workedMin: number, graceS: number): string {
  return zhOf(job)
    ? ZH.soft(workedMin, graceS)
    : `Soft time limit reached. It is ${new Date().toISOString()}, you have worked ${workedMin} minutes, and you have ${graceS} seconds left. Stop starting new work now: commit what is finished and call task__report, listing exactly what is unfinished.`;
}

export function cancelText(job: Job, graceS: number): string {
  return zhOf(job)
    ? ZH.cancel(graceS)
    : `The manager is stopping this job. Within ${graceS} seconds: start nothing new, commit what is finished, and call task__report saying where you got to.`;
}

/** 返工：把验收没过的几条原样带上，再带一遍授权表（agy 返工时越过权限的那次，adr-036 §2） */
export function reworkText(job: Job, why: string[]): string {
  const zh = zhOf(job);
  return [
    zh
      ? ZH.reworkHead
      : "Your delivery did not pass acceptance; keep working. What failed:",
    ...why.map((w) => `- ${w}`),
    zh
      ? ZH.reworkTail
      : "Your authority list still applies: ask with task__ask before changing public interfaces or anything outside your scope. Call task__report again when done.",
  ].join("\n");
}

/** 最短工作时长没到就交了：送回去接着干 */
export function tooEarlyText(
  job: Job,
  worked: number,
  min: number,
  left: number,
): string {
  return zhOf(job)
    ? ZH.tooEarly(worked, min, left)
    : `You handed in after ${worked} minutes; this task is expected to take at least ${min}. Keep working on what is not done (about ${left} more minutes); for anything truly impossible, say what you tried, then call task__report again.`;
}

/** 换会话接手的第一句话（§8.7，实测过跨 agent 接手） */
export function handoffText(job: Job, from: Report | undefined): string {
  const zh = zhOf(job);
  const decided = job.asks
    .filter((a) => a.answer && a.by !== "default")
    .map((a) => `- ${a.question} → ${a.answer}`);
  const report = from
    ? JSON.stringify(from, null, 1)
    : zh
      ? ZH.noReport
      : "(none)";
  if (zh) return ZH.handoff(report, decided);
  return [
    "You are taking over a job from a previous session, which had to stop. You have none of its memory. What it handed in last:",
    report,
    decided.length
      ? `Decisions the manager already gave:\n${decided.join("\n")}`
      : "",
    "Call task__brief now to read the full brief and your authority. Check the actual state of the repository yourself (git log, git status, the test suite) instead of trusting the summary, finish what is unfinished, commit, and hand in with task__report.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** 「等着」一类的默认做法（task__ask 拒收） */
export const isWaiting = (s: string) =>
  /^(wait|hold|pause|leave|keep (it|them) pending|do nothing)/i.test(s) ||
  ZH.waiting.test(s);

// —— 给管理者的一行（§7.2）——

export const cut = (s: string, n: number) => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};

/** 拼一行；放不下的截尾，并说全文去哪取 */
export function line(head: string, parts: string[]): string {
  const raw = `${head} ${parts.filter(Boolean).join(" · ")}`;
  if (raw.length <= EVENT_LINE_MAX) return raw;
  return `${raw.slice(0, EVENT_LINE_MAX - 22)}… (full: jobs__events)`;
}

export function askLine(a: Ask): string[] {
  const opts = a.options
    .map((o, i) => `${i + 1}.${cut(o.replace(/^\s*\d+[.)]\s*/, ""), 70)}`)
    .join(" / ");
  return [
    `${a.kind === "permission" ? "PERMISSION" : "ASK"} ${a.id}`,
    a.noDefault ? "no default" : `default: ${cut(a.fallback ?? "", 90)}`,
    cut(a.question, 160),
    opts,
    a.recommend ? `recommends: ${cut(a.recommend, 80)}` : "",
  ];
}

export function reportLine(r: Report, extra: string[]): string[] {
  const done = r.items.filter((i) => i.status === "done").length;
  return [
    `REPORT ${done}/${r.items.length || 0} done`,
    ...extra,
    cut(r.summary, 200),
    r.forLead.length ? `for you: ${cut(r.forLead.join("; "), 120)}` : "",
  ];
}

export const minutes = (ms: number) => Math.max(0, Math.round(ms / 60_000));
