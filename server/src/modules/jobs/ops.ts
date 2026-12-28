import fs from "node:fs";
import path from "node:path";
import { fail, num, type Out, rec, str } from "./args.ts";
import type { Engine } from "./engine.ts";
import { isLive, type Job, type Manager } from "./model.ts";
import { clear } from "./queue.ts";
import { isWinding, started } from "./stop.ts";
import * as sys from "./sys.ts";
import { cut, envelope, minutes } from "./text.ts";

/** 管理者动活单（adr-036 §5）：送话、答复、停、评分、关单 */

export async function send(
  e: Engine,
  m: Manager,
  job: Job,
  a: Record<string, unknown>,
): Promise<Out> {
  if (job.life === "closed")
    return fail("E_CLOSED", "This job is closed; start a new one.");
  let message = str(a.message);
  const file = str(a.message_file);
  if (!message && file) {
    try {
      message = fs
        .readFileSync(
          path.resolve(e.d.projectPath(m.projectId) ?? process.cwd(), file),
          "utf8",
        )
        .slice(0, 100_000)
        .trim();
    } catch {
      return fail("E_ARG", `Cannot read message_file ${file}.`);
    }
  }
  if (!message) return fail("E_ARG", "message (or message_file) is required.");
  const limits = rec(a.limits);
  if (limits.soft_s !== undefined || limits.grace_s !== undefined) {
    // 正在被温和取消的不改时限：改了会把「到点硬停」换成普通时限，取消就悄悄失效了
    if (isWinding(e, job))
      return fail(
        "E_BUSY",
        "It is being cancelled and wrapping up; limits cannot be changed now. Wait for the turn to end, then send again.",
      );
    job.limits = {
      ...job.limits,
      softS: num(limits.soft_s, 60, 24 * 3600, job.limits.softS),
      graceS: num(limits.grace_s, 15, 3600, job.limits.graceS),
    };
    // 软时限到了、已经在收尾的：续了时限就回到接着干，新的软时限到了才会再提醒收尾
    if (job.life === "wrapping") job.life = "running";
    e.rearm(job);
  }
  const kind = a.kind === "rework" ? "rework" : "directive";
  const mode = a.mode === "queue" || a.mode === "interrupt" ? a.mode : "steer";
  if (kind === "rework") job.autoLeft = job.acceptance?.autoContinue ?? 0;
  const text = envelope(job, kind, message);
  const delivery = await e.deliver(job, text, mode);
  return {
    ok: {
      delivery,
      turn: job.turn,
      state: job.life,
    },
  };
}

export function answer(e: Engine, job: Job, a: Record<string, unknown>): Out {
  const id = str(a.request_id);
  const q = job.asks.find((x) => x.id === id);
  if (!q)
    return fail("E_NOT_FOUND", `No request ${id} in this job.`, {
      pending: job.asks.filter((x) => !x.answer).map((x) => x.id),
    });
  const decision = str(a.decision);
  // 权限请求：scope=turn 是「这一轮同类的都放行」
  const turnWide = q.kind === "permission" && a.scope === "turn";
  if (!decision) return fail("E_ARG", "decision is required.");
  const late = q.answer !== undefined && q.by !== "default";
  if (late)
    return fail(
      "E_ARG",
      `Request ${id} was already answered (${q.by}): ${cut(q.answer ?? "", 100)}`,
    );
  // 选项编号换成那一项的字
  const n = /^\s*(\d)\b/.exec(decision)?.[1];
  const option =
    n && q.kind === "question" ? q.options[Number(n) - 1] : undefined;
  const text =
    option &&
    !decision.toLowerCase().includes(option.toLowerCase().slice(0, 20))
      ? `${decision} (= ${option})`
      : decision;
  const waiting = e.hasWaiter(job, q.id);
  e.answer(job, q, turnWide ? `${text} (for this turn)` : text, "manager");
  // 权限请求的答复只回那张卡；提问不管它还在不在等，都再作为一句话送过去（在等的那条由 task__ask 送）
  if (q.kind === "question" && !waiting)
    void e.deliver(job, envelope(job, "answer", text, q.id));
  return {
    ok: {
      answered: q.id,
      delivered:
        q.kind === "permission"
          ? "to its permission request"
          : waiting
            ? "into its waiting call, and as a message"
            : "as a message (it was no longer waiting)",
    },
  };
}

export async function cancel(
  e: Engine,
  job: Job,
  a: Record<string, unknown>,
): Promise<Out> {
  if (job.life === "queued") {
    clear(e, job);
    job.life = "idle";
    delete job.queuedFor;
    job.outcome = "cancelled";
    job.reason = "removed from the queue by the manager";
    e.touch(job);
    return {
      ok: {
        state: "idle",
        outcome: "cancelled",
        note: "It was still queued; nothing ran.",
      },
    };
  }
  // 还在起（工作区、agent 进程都还没好，没有会话可停）：等它起好再停。
  // 以前直接去停一个不存在的会话，这次调用一直挂到这路活自己做完，活照干，最后还被记成取消
  await started(job);
  if (!isLive(job.life))
    return {
      ok: {
        state: job.life,
        ...(job.outcome ? { outcome: job.outcome } : {}),
        ...(job.scene ? { scene: job.scene } : {}),
        note: "No turn is running.",
      },
    };
  if (a.mode !== "now") {
    const how = await e.graceful(job);
    if (how === "verifying")
      return {
        ok: {
          state: "verifying",
          note: "Its turn already ended and its acceptance checks are running, so there is no turn to stop. It will not be sent back to rework if they fail. The result arrives as an event.",
        },
      };
    if (how === "none")
      return {
        ok: {
          state: job.life,
          ...(job.outcome ? { outcome: job.outcome } : {}),
          note: "No turn is running.",
        },
      };
    return {
      ok: {
        state: "wrapping",
        grace_s: job.limits.graceS,
        note: "It was told to commit and report; a hard stop follows when the grace time is up. The result arrives as an event.",
      },
    };
  }
  await e.hardStop(job, "cancelled", "stopped by the manager");
  return { ok: { state: job.life, outcome: job.outcome, scene: job.scene } };
}

export function rate(
  e: Engine,
  m: Manager,
  job: Job,
  a: Record<string, unknown>,
): Out {
  const d = rec(a.dimensions);
  const dims: Record<string, number> = {};
  for (const k of ["correct", "complete", "on_brief", "efficient"])
    if (typeof d[k] === "number") dims[k] = num(d[k], 0, 100, 0);
  if (Object.keys(dims).length === 0)
    return fail(
      "E_ARG",
      "dimensions needs at least one of correct, complete, on_brief, efficient (0-100).",
    );
  const score = Math.round(
    Object.values(dims).reduce((x, y) => x + y, 0) / Object.values(dims).length,
  );
  const taskType = str(a.task_type).slice(0, 100) || "unspecified";
  const reason = str(a.reason).slice(0, 1000);
  job.rating = { at: Date.now(), dims, score, taskType, reason };
  for (const s of job.sessions)
    e.d.roles.rate(s, `manager:${m.id}`, { dims, score, taskType, reason });
  e.touch(job);
  const o = job.observed ?? {};
  return {
    ok: {
      rated: job.id,
      score,
      objective: {
        outcome: job.outcome,
        checks: (job.checks ?? []).map((c) => `${c.name}:${c.verdict}`),
        reworks: (job.acceptance?.autoContinue ?? 0) - job.autoLeft,
        violations: job.violations.length,
        asks: job.asks.length,
        worked_min: minutes(e.view(job).workedMs),
        commits: (o.commits as unknown[] | undefined)?.length ?? 0,
      },
    },
  };
}

export async function close(
  e: Engine,
  job: Job,
  a: Record<string, unknown>,
  /** 主人在界面上关的：不要求先评分 */
  byOwner = false,
): Promise<Out> {
  if (job.life === "closed")
    return { ok: { closed: job.id, note: "Already closed." } };
  if (isLive(job.life))
    return fail(
      "E_BUSY",
      "It is still working; stop it with jobs__cancel first.",
    );
  if (!byOwner && job.turn > 0 && !job.rating)
    return fail("E_NOT_RATED", "Rate it with jobs__rate before closing.");
  clear(e, job);
  e.stopServices(job);
  job.leases = [];
  let workspace: Record<string, unknown> | undefined;
  const project = e.d.projectPath(job.projectId);
  const ws = job.workspace;
  if (ws?.own && project) {
    await sys.unlockWorktree(project, ws.dir);
    const obs = await sys.observe(ws.dir);
    const dirty = obs.uncommitted.length + obs.untracked.length;
    const ahead = ws.branch ? await aheadOf(project, ws.branch) : 0;
    if (a.keep_workspace === true || dirty > 0 || ahead > 0)
      workspace = {
        removed: false,
        path: ws.dir,
        branch: ws.branch,
        why:
          a.keep_workspace === true
            ? "kept as asked"
            : dirty > 0
              ? `${dirty} uncommitted file(s)`
              : `${ahead} commit(s) not merged into the project's current branch`,
      };
    else {
      const ok = await removeTree(project, ws.dir, ws.branch);
      workspace = ok
        ? { removed: true }
        : { removed: false, path: ws.dir, why: "could not remove it" };
    }
  }
  for (const s of job.sessions)
    await e.d.sessions.update(s, { archived: true }).catch(() => undefined);
  job.life = "closed";
  job.closedAt = Date.now();
  e.touch(job);
  e.emit(job, "closed", "carry", [
    `CLOSED`,
    workspace?.removed === false
      ? `worktree kept: ${String(workspace.why)}`
      : "",
  ]);
  e.pump();
  return { ok: { closed: job.id, ...(workspace ? { workspace } : {}) } };
}

async function aheadOf(repo: string, branch: string): Promise<number> {
  const r = await sys.runShell(
    repo,
    `git rev-list --count HEAD..refs/heads/${branch.replace(/[^\w./-]/g, "")}`,
    15_000,
  );
  return r.exit === 0 ? Number(r.tail.trim()) || 0 : 0;
}

async function removeTree(
  repo: string,
  dir: string,
  branch?: string,
): Promise<boolean> {
  const r = await sys.runShell(
    repo,
    `git worktree remove '${dir.replace(/'/g, `'\\''`)}'${branch ? ` && git branch -d '${branch.replace(/'/g, "")}'` : ""}`,
    60_000,
  );
  return r.exit === 0;
}
