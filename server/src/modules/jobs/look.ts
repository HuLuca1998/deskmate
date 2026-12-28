import { lastReply } from "../../chat/dispatch/text.ts";
import { fail, num, type Out, str, strs } from "./args.ts";
import type { Engine } from "./engine.ts";
import { findJob } from "./manager.ts";
import { currentSession, isLive, type Job, type Manager } from "./model.ts";
import { cut, minutes } from "./text.ts";

/** 管理者看活单（adr-036 §5）：清单、一路的状态、事件、等、三栏结果 */

export function line(e: Engine, j: Job) {
  const now = Date.now();
  const v = e.view(j);
  return {
    job: j.id,
    label: j.label,
    role: j.role,
    agent: j.agent,
    state: j.life,
    ...(j.outcome ? { outcome: j.outcome } : {}),
    turn: j.turn,
    worked_min: minutes(v.workedMs),
    ...(isLive(j.life) && j.lastActivityAt
      ? { idle_min: minutes(now - j.lastActivityAt) }
      : {}),
    ...(j.softAt && isLive(j.life)
      ? { soft_limit_in_min: Math.round((j.softAt - now) / 60_000) }
      : {}),
    ...(j.queuedFor ? { queued_for: j.queuedFor } : {}),
    pending: j.asks.filter((x) => !x.answer).map((x) => x.id),
    ...(j.leases.length
      ? {
          leases: j.leases.map((l) =>
            l.value ? `${l.name}=${l.value}` : l.name,
          ),
        }
      : {}),
    rated: j.rating !== undefined,
  };
}

export function list(e: Engine, m: Manager, a: Record<string, unknown>): Out {
  const jobs = e.store.jobs.filter(
    (j) => j.manager === m.id && (a.all === true || j.life !== "closed"),
  );
  return {
    ok: { jobs: jobs.map((j) => line(e, j)), last_seq: e.store.lastSeq },
  };
}

export function status(e: Engine, job: Job) {
  const s = currentSession(job);
  const detail = s ? e.d.sessions.get(s) : undefined;
  const ev = detail?.events ?? [];
  const running = [...(e.cmds.get(job.id)?.values() ?? [])]
    .filter((c) => c.exit === undefined)
    .slice(-2);
  const recent = [...(e.cmds.get(job.id)?.values() ?? [])]
    .filter((c) => c.exit !== undefined)
    .slice(-5);
  const plan = ev.findLast((x) => x.type === "plan");
  const raw = e.d.sessions.raw(s);
  const now = Date.now();
  return {
    ...line(e, job),
    clock: {
      now: new Date(now).toISOString(),
      ...(job.turnStartedAt
        ? { turn_started: new Date(job.turnStartedAt).toISOString() }
        : {}),
      ...(job.softAt ? { soft_at: new Date(job.softAt).toISOString() } : {}),
      ...(job.hardAt ? { hard_at: new Date(job.hardAt).toISOString() } : {}),
    },
    activity: {
      ...(job.lastActivityAt
        ? {
            last_at: new Date(job.lastActivityAt).toISOString(),
            idle_s: Math.round((now - job.lastActivityAt) / 1000),
          }
        : {}),
      current: running.map((c) => ({
        cmd: cut(c.cmd, 200),
        running_s: Math.round((now - c.at) / 1000),
      })),
      recent: recent.map((c) => ({ cmd: cut(c.cmd, 160), exit: c.exit })),
    },
    ...(plan?.type === "plan"
      ? {
          plan: plan.entries.map((p) => ({
            text: cut(p.content, 160),
            status: p.status,
          })),
        }
      : {}),
    pending: job.asks
      .filter((x) => !x.answer)
      .map((x) => ({
        request_id: x.id,
        kind: x.kind,
        question: x.question,
        options: x.options,
        waiting_s: Math.round((now - x.at) / 1000),
      })),
    ...(raw?.usage ? { context: raw.usage } : {}),
    ...(job.workspace
      ? { workspace: { path: job.workspace.dir, branch: job.workspace.branch } }
      : {}),
    ...(job.observed
      ? {
          last_turn: {
            commits:
              (job.observed.commits as unknown[] | undefined)?.length ?? 0,
            uncommitted:
              (job.observed.uncommitted as unknown[] | undefined)?.length ?? 0,
          },
        }
      : {}),
    services: job.services,
    helpers: e.d.sessions
      .all()
      .filter((x) => x.parent && job.sessions.includes(x.parent))
      .map((x) => ({ session: x.id, role: x.role, state: x.job })),
    violations: job.violations,
  };
}

export function events(e: Engine, m: Manager, a: Record<string, unknown>): Out {
  const kinds = strs(a.kinds, 30, 40);
  const jobRef = str(a.job);
  const job = jobRef ? findJob(e, m, jobRef) : undefined;
  if (kinds.includes("activity")) {
    if (!job) return fail("E_ARG", "kinds=['activity'] needs a job.");
    const ev = e.d.sessions.get(currentSession(job)).events;
    const out = ev
      .filter(
        (x) => x.type === "tool" || x.type === "text" || x.type === "notice",
      )
      .slice(-num(a.limit, 1, 200, 50))
      .map((x) =>
        x.type === "tool"
          ? {
              at: x.t,
              tool: cut(x.tool.title ?? x.tool.kind ?? "", 120),
              ...(x.tool.input ? { input: cut(x.tool.input, 200) } : {}),
              ...(x.tool.exit !== undefined ? { exit: x.tool.exit } : {}),
              ...(x.tool.status ? { status: x.tool.status } : {}),
            }
          : x.type === "text"
            ? { at: x.t, says: cut(x.text, 300) }
            : { at: x.t, notice: cut(x.text, 200) },
      );
    return {
      ok: {
        job: job.id,
        activity: out,
        transcript: `open session ${currentSession(job)} in Deskmate`,
      },
    };
  }
  const after = num(a.after, 0, Number.MAX_SAFE_INTEGER, 0);
  const got = e.store.eventsAfter(
    after,
    (x) =>
      x.manager === m.id &&
      (!job || x.job === job.id) &&
      (!kinds.length || kinds.includes(x.kind)),
    num(a.limit, 1, 500, 100),
  );
  return {
    ok: {
      events: got.events,
      next: got.events.at(-1)?.seq ?? after,
      ...(got.gap ? { missed: got.gap } : {}),
    },
  };
}

/**
 * 没带游标来等：接着这个管理者上次取到的地方给。游标记在管理者的连接上、跟着存盘——以前是这个文件里的一张内存表，
 * app 重启后回到「现在」：重启前没取走的事件被跳过，这次调用挂满超时回空
 */
export async function wait(
  e: Engine,
  m: Manager,
  a: Record<string, unknown>,
): Promise<Out> {
  const after =
    typeof a.after === "number" ? a.after : (m.waitCursor ?? e.store.lastSeq);
  await e.waitFor(m.id, after, num(a.timeout_s, 1, 240, 60) * 1000);
  const got = e.store.eventsAfter(after, (x) => x.manager === m.id, 200);
  const next = got.events.at(-1)?.seq ?? after;
  if (m.waitCursor !== next) {
    m.waitCursor = next;
    e.store.saveJobs();
  }
  const mine = e.store.jobs.filter((j) => j.manager === m.id);
  return {
    ok: {
      events: got.events,
      next,
      still_running: mine
        .filter((j) => isLive(j.life) || j.life === "queued")
        .map((j) => ({
          job: j.id,
          label: j.label,
          state: j.life,
          worked_min: minutes(e.view(j).workedMs),
          idle_min: j.lastActivityAt
            ? minutes(Date.now() - j.lastActivityAt)
            : undefined,
        })),
    },
  };
}

export function result(e: Engine, job: Job, full: boolean) {
  const o = job.observed ?? {};
  const short = (v: unknown, n: number) =>
    Array.isArray(v) ? v.slice(0, n) : v;
  return {
    job: job.id,
    label: job.label,
    turn: job.turn,
    state: job.life,
    ...(job.outcome ? { outcome: job.outcome } : {}),
    ...(job.reason ? { reason: job.reason } : {}),
    worked_min: minutes(e.view(job).workedMs),
    reported: job.report
      ? { given: true, ...job.report }
      : {
          given: false,
          last_message: cut(
            lastReply(e.d.sessions.get(currentSession(job)).events),
            600,
          ),
        },
    observed: full
      ? o
      : {
          ...o,
          commands: short(
            (o.commands as unknown[] | undefined)?.filter(
              (c) => (c as { exit: unknown }).exit !== 0,
            ),
            20,
          ),
          refs: short(
            (o.refs as { exists: boolean }[] | undefined)?.filter(
              (r) => !r.exists,
            ),
            20,
          ),
        },
    checks: (job.checks ?? []).map((c) =>
      full ? c : { ...c, tail: cut(String(c.tail ?? ""), 400) },
    ),
    ...(job.scene ? { scene: job.scene } : {}),
    ...(job.workspace
      ? {
          workspace: {
            path: job.workspace.dir,
            branch: job.workspace.branch,
            base: job.workspace.base,
          },
        }
      : {}),
    transcript: `Deskmate conversation ${currentSession(job)}`,
  };
}
