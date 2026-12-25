import path from "node:path";
import { covers } from "../../chat/dispatch/access.ts";
import { backToRunning, forbidden, settleAsk } from "./activity.ts";
import type { Engine } from "./engine.ts";
import { currentSession, isLive, type Job, type ReportItem } from "./model.ts";
import * as sys from "./sys.ts";
import { briefOf, cut, envelope, isWaiting, jobRules } from "./text.ts";
import { K } from "./tools.ts";

/**
 * 子 agent 往上说话的工具（adr-036 §4.3、§6）：对象永远是管理者。
 * 长度由工具卡（管理者那边一条通知超过 500 字符会截断）；task__ask 先挂着等答案。
 */

export type Reply = { ok: unknown } | { error: string };

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const strs = (v: unknown, max = 50) =>
  Array.isArray(v)
    ? v
        .filter((x): x is string => typeof x === "string" && x.trim() !== "")
        .map((x) => x.trim().slice(0, 1000))
        .slice(0, max)
    : [];

/** 同一路两条 attention 之间至少隔多久；太密的降成 fyi（限速，不替它挑内容） */
const ATTENTION_GAP_MS = 2 * 60_000;

export async function taskCall(
  e: Engine,
  session: string,
  name: string,
  a: Record<string, unknown>,
): Promise<Reply> {
  const job = e.store.bySession(session);
  if (!job)
    return { error: "This session is not a job of an outside manager." };
  if (currentSession(job) !== session)
    return {
      error:
        "This session was replaced by a newer one for the same job; stop working here.",
    };
  switch (name) {
    case K.brief:
      return { ok: brief(e, job) };
    case K.ask:
      return ask(e, job, a);
    case K.tell:
      return tell(e, job, a);
    case K.report:
      return report(e, job, a);
    case K.service:
      return service(e, job, a);
    case K.lease:
      return lease(e, job, a);
  }
  return { error: `Unknown tool ${name}.` };
}

function brief(_e: Engine, job: Job) {
  const now = Date.now();
  const worked =
    job.workedMs +
    (isLive(job.life) && job.turnStartedAt ? now - job.turnStartedAt : 0);
  return {
    you: "a helper assigned directly by your lead",
    lead: "the manager (another AI, outside this app, acting for the owner)",
    job: job.label,
    rules: jobRules(job),
    brief: briefOf(job, {}),
    workspace: job.workspace
      ? { dir: job.workspace.dir, branch: job.workspace.branch }
      : undefined,
    clock: {
      now: new Date(now).toISOString(),
      worked_min: Math.round(worked / 60_000),
      turn: job.turn,
      ...(job.softAt
        ? { soft_limit_in_min: Math.round((job.softAt - now) / 60_000) }
        : {}),
      ...(job.hardAt
        ? { hard_limit_in_min: Math.round((job.hardAt - now) / 60_000) }
        : {}),
      ...(job.limits.minWorkS
        ? { expected_at_least_min: Math.round(job.limits.minWorkS / 60) }
        : {}),
    },
    questions: job.asks.map((q) => ({
      request_id: q.id,
      question: q.question,
      state: q.answer ? "answered" : "pending",
      ...(q.answer ? { answer: q.answer, by: q.by } : {}),
    })),
    resources: job.leases,
    services: job.services,
  };
}

async function ask(
  e: Engine,
  job: Job,
  a: Record<string, unknown>,
): Promise<Reply> {
  const question = str(a.question);
  const options = strs(a.options, 8);
  const recommend = str(a.recommend);
  const fallback = str(a.default_action);
  const noDefault = a.no_default === true;
  const long = [
    ["question", question, 200],
    ["recommend", recommend, 200],
    ["default_action", fallback, 200],
    ...options.map((o, i) => [`options[${i}]`, o, 140] as const),
  ].filter(([, v, m]) => (v as string).length > (m as number));
  if (long.length)
    return {
      error: `Too long: ${long.map(([k, v, m]) => `${k} is ${(v as string).length} characters (max ${m})`).join("; ")}. Shorten and call again; put details in a file and give its path.`,
    };
  if (!question) return { error: "question is required." };
  if (options.length < 2 || options.length > 4)
    return { error: "Give 2 to 4 options." };
  if (!fallback && !noDefault)
    return {
      error:
        "Give default_action (one concrete step you will take) or set no_default: true.",
    };
  if (fallback && isWaiting(fallback))
    return {
      error:
        "default_action must be a step forward, not waiting. If you truly cannot proceed on this point, set no_default: true instead.",
    };
  const q = e.newAsk(job, {
    kind: "question",
    question,
    options,
    ...(recommend ? { recommend } : {}),
    ...(fallback ? { fallback } : {}),
    ...(noDefault ? { noDefault: true } : {}),
  });
  const got = await e.waitAnswer(job, q, e.t.askWaitMs);
  if (got) {
    // 两条路一起送（§4.4）：工具结果之外再作为管理者的一句话送进去，codex 的自动审查才认扩围的批准
    const copy = envelope(
      job,
      "answer",
      `${got}\n(Same as the answer you already received from task__ask for ${q.id}.)`,
      q.id,
    );
    setTimeout(() => void e.deliver(job, copy), 1500).unref?.();
    return {
      ok: { request_id: q.id, answered: true, from: "your lead", answer: got },
    };
  }
  if (!noDefault) q.by = "default";
  // 等不到答复、它接着往下干了：活单回到在跑（请求本身还留着，晚到的答复照样送进去）
  backToRunning(e, job);
  return {
    ok: {
      request_id: q.id,
      answered: false,
      note: noDefault
        ? "No answer yet. Do not wait. Finish everything that does not depend on this decision, then call task__report and say what is blocked. A late answer arrives as a message from your lead."
        : "No answer yet. Do not wait. Take your default_action now and carry on. A late answer arrives as a message from your lead; follow it if it differs.",
    },
  };
}

const last = new Map<string, number>();

function tell(e: Engine, job: Job, a: Record<string, unknown>): Reply {
  const text = str(a.text);
  if (!text) return { error: "text is required." };
  if (text.length > 300)
    return {
      error: `Too long (${text.length} characters, max 300). Shorten it.`,
    };
  const kind =
    ["risk", "decision", "milestone", "finding"].find((k) => k === a.kind) ??
    "finding";
  let level = a.level === "attention" ? "attention" : "fyi";
  let note = "Delivered to your lead.";
  if (level === "attention") {
    const before = last.get(job.id) ?? 0;
    if (Date.now() - before < ATTENTION_GAP_MS) {
      level = "fyi";
      note =
        "Delivered as fyi: your lead has not caught up with your previous attention message yet.";
    } else last.set(job.id, Date.now());
  }
  job.tells += 1;
  if (kind === "decision") job.report?.decisions.push(text);
  e.touch(job);
  e.emit(job, "tell", level === "attention" ? "wake" : "carry", [
    `TELL ${level}/${kind}`,
    text,
  ]);
  return { ok: note };
}

function report(e: Engine, job: Job, a: Record<string, unknown>): Reply {
  const summary = str(a.summary);
  if (!summary) return { error: "summary is required." };
  if (summary.length > 600)
    return {
      error: `summary is too long (${summary.length} characters, max 600).`,
    };
  const items: ReportItem[] = Array.isArray(a.items)
    ? a.items
        .filter(
          (x): x is Record<string, unknown> =>
            typeof x === "object" && x !== null,
        )
        .slice(0, 100)
        .map((x) => ({
          criterion: str(x.criterion).slice(0, 400) || "(unnamed)",
          status:
            x.status === "done" || x.status === "partial"
              ? x.status
              : "not_done",
          ...(str(x.evidence)
            ? { evidence: str(x.evidence).slice(0, 1000) }
            : {}),
        }))
    : [];
  // 它这一轮里用 task__tell 报过的「我自己定了」，自动列进来
  const told = job.report?.turn === job.turn ? job.report.decisions : [];
  job.report = {
    at: Date.now(),
    turn: job.turn,
    summary,
    items,
    unfinished: strs(a.unfinished),
    decisions: [...new Set([...told, ...strs(a.decisions)])].slice(0, 50),
    forLead: strs(a.for_lead),
  };
  e.touch(job);
  return { ok: "Report recorded. You may end your turn." };
}

async function service(
  e: Engine,
  job: Job,
  a: Record<string, unknown>,
): Promise<Reply> {
  const name = str(a.name)
    .replace(/[^\w.-]+/g, "-")
    .slice(0, 40);
  const command = str(a.command);
  if (!name || !command) return { error: "name and command are required." };
  const home = job.workspace?.dir || e.d.projectPath(job.projectId);
  if (!home) return { error: "This job has no project directory." };
  // 命令是在 agent 自己的沙箱外面跑的（主人的 shell），所以这里要把它本来绕过去的几道关补上：
  // 禁用的命令照样禁；目录只能在这一路的工作区（或项目）里面；权限档不到「跑命令不用问」的，先过管理者
  const bad = forbidden(job, command);
  if (bad)
    return {
      error: `That command is not allowed for this job (matches ${bad}).`,
    };
  const cwd = path.resolve(home, str(a.cwd) || ".");
  if (cwd !== home && !cwd.startsWith(home + path.sep))
    return { error: "cwd must be inside this job's workspace." };
  if (!covers(job.perms.tier, "auto")) {
    const asked = e.newAsk(job, {
      kind: "permission",
      question: cut(`start service ${name}: ${command}`, 380),
      options: ["allow", "deny"],
      noDefault: true,
    });
    const got = await e.waitAnswer(job, asked, e.t.permWaitMs);
    if (!got) settleAsk(e, job, asked, "no answer");
    if (!got || !/^(1|allow|yes|approve|ok)/i.test(got.trim()))
      return {
        error:
          "Your lead did not approve starting this service. Report what you need instead of starting it.",
      };
    const manager = e.store.manager(job.manager);
    if (manager && !covers(manager.ceiling, "auto"))
      return {
        error: `Starting a service runs a command outside your sandbox, which is beyond your lead's ceiling (${manager.ceiling}). The owner has to raise it in Deskmate settings.`,
      };
  }
  if (!e.d.spawn)
    return {
      error: "Long-running services are not available in this Deskmate.",
    };
  const port =
    typeof a.port === "number" && a.port > 0 && a.port < 65536
      ? Math.floor(a.port)
      : undefined;
  const h = e.d.spawn({
    key: `job:${job.id}:${name}`,
    command,
    cwd,
    env: e.leaseEnv(job),
  });
  const rec = {
    name,
    command: command.slice(0, 4000),
    ...(port ? { port } : {}),
    ...(h.pid ? { pid: h.pid } : {}),
    state: "starting" as "starting" | "running" | "exited",
  };
  job.services = [...job.services.filter((s) => s.name !== name), rec];
  e.serviceOf(job, name, h);
  h.onExit((detail) => {
    rec.state = "exited";
    (rec as { detail?: string }).detail = detail.slice(0, 500);
    e.touch(job);
  });
  const ready = port ? await sys.waitPort(port, 60_000) : true;
  if (rec.state !== "exited") rec.state = ready ? "running" : "starting";
  e.touch(job);
  return {
    ok: {
      service: name,
      state: rec.state,
      ...(port ? { port, ready } : {}),
      note: "It keeps running until your lead closes the job. Do not start it again yourself.",
    },
  };
}

function lease(e: Engine, job: Job, a: Record<string, unknown>): Reply {
  const lock = str(a.lock);
  const pool = str(a.pool);
  const got = e.sched.take(job, {
    ...(lock ? { lock } : {}),
    ...(pool ? { pool } : {}),
    ...(typeof a.units === "number" ? { units: a.units } : {}),
  });
  if ("unknown" in got) return { error: `Unknown pool: ${got.unknown}.` };
  if ("busy" in got) return { ok: { granted: false, why: got.busy } };
  if (
    !job.leases.some(
      (l) => l.kind === got.lease.kind && l.name === got.lease.name,
    )
  )
    job.leases = [...job.leases, got.lease];
  e.touch(job);
  return { ok: { granted: true, lease: got.lease } };
}
