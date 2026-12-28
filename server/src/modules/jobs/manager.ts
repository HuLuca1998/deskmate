import fs from "node:fs";
import path from "node:path";
import { covers } from "../../chat/dispatch/access.ts";
import { AGENT_IDS } from "../../contract/chat/views.ts";
import { TIERS } from "../../contract/jobs.ts";
import {
  fail,
  num,
  type Out,
  readAcceptance,
  readCharter,
  readPerms,
  readResources,
  rec,
  str,
  strs,
} from "./args.ts";
import type { Engine } from "./engine.ts";
import { events, list, result, status, wait } from "./look.ts";
import {
  currentSession,
  isLive,
  type Job,
  type Limits,
  type Manager,
} from "./model.ts";
import { answer, cancel, close, rate, send } from "./ops.ts";
import { conflicts, listRules } from "./rules.ts";
import * as sys from "./sys.ts";
import { cut } from "./text.ts";
import { J } from "./tools.ts";
import { trial } from "./trial.ts";

/**
 * 管理者的工具（adr-036 §5）。出错一律回 { error: { code, message, details? } }，码见 §5 的表；
 * 撞并发、撞名额、负载高、等待到时都不是错。
 */

export type { Out } from "./args.ts";

export interface ManagerCtx {
  /** 管理者挂监视用的命令 */
  watch(m: Manager): string;
}

/** 任务书最长这么多字（和 model.ts 读回时认的长度一致） */
const TASK_MAX = 100_000;

export async function managerCall(
  e: Engine,
  ctx: ManagerCtx,
  m: Manager,
  name: string,
  a: Record<string, unknown>,
): Promise<Out> {
  m.lastSeenAt = Date.now();
  if (name === J.health) return health(e, ctx, m, a);
  if (name === J.catalog) return catalog(e, m);
  if (name === J.roleNew) return roleNew(e, a);
  if (name === J.start) return start(e, m, a);
  if (name === J.list) return list(e, m, a);
  if (name === J.events) return events(e, m, a);
  if (name === J.wait) return wait(e, m, a);
  if (name === J.trial) return trial(e, m, a);
  const job = findJob(e, m, a.job);
  if (!job)
    return fail(
      e.store.jobs.some((j) => j.id === a.job || j.label === a.job)
        ? "E_NOT_YOURS"
        : "E_NOT_FOUND",
      `No job ${String(a.job ?? "")} of yours. See jobs__list.`,
    );
  switch (name) {
    case J.status:
      return { ok: status(e, job) };
    case J.send:
      return send(e, m, job, a);
    case J.answer:
      return answer(e, job, a);
    case J.cancel:
      return cancel(e, job, a);
    case J.result:
      return { ok: result(e, job, a.detail === "full") };
    case J.rate:
      return rate(e, m, job, a);
    case J.close:
      return close(e, job, a);
  }
  return fail("E_ARG", `Unknown tool ${name}.`);
}

export function findJob(e: Engine, m: Manager, ref: unknown): Job | undefined {
  const r = str(ref);
  if (!r) return undefined;
  const mine = e.store.jobs.filter((j) => j.manager === m.id);
  return (
    mine.find((j) => j.id === r) ??
    mine
      .filter((j) => j.label === r)
      .sort(
        (x, y) => (x.life === "closed" ? 1 : 0) - (y.life === "closed" ? 1 : 0),
      )[0]
  );
}

async function health(
  e: Engine,
  ctx: ManagerCtx,
  m: Manager,
  a: Record<string, unknown>,
): Promise<Out> {
  const agents = await e.health.check(a.probe === true);
  const mm = sys.machine();
  const mine = e.store.jobs.filter((j) => j.manager === m.id);
  return {
    ok: {
      project: e.d.projectPath(m.projectId),
      ceiling: m.ceiling,
      agents,
      load: {
        load1: Number(mm.load1.toFixed(2)),
        cores: mm.cores,
        free_mem_pct: Math.round(mm.freePct),
      },
      jobs: {
        running: mine.filter((j) => isLive(j.life)).length,
        queued: mine.filter((j) => j.life === "queued").length,
        open: mine.filter((j) => j.life !== "closed").length,
      },
      last_seq: e.store.lastSeq,
      watch: ctx.watch(m),
      how_to_watch:
        "Run `watch` as a background monitor (Claude Code: the Monitor tool, timeout at most 30 min; when it expires, re-arm with --after <the last sequence number you saw>). Each line is one event that needs you, starting with its sequence number; numbers skip over status events that only ride along. If the monitor says lines were suppressed, read them with jobs__events after your last number.",
    },
  };
}

function catalog(e: Engine, m: Manager): Out {
  const view = e.d.roles.view();
  const project = e.d.projectPath(m.projectId);
  return {
    ok: {
      roles: view.roles.map((r) => {
        const calls = view.calls.filter((c) => c.role === r.code);
        const ended = calls.filter((c) => c.endedAt !== undefined);
        const scored = calls.filter((c) => c.score !== undefined);
        return {
          code: r.code,
          name: r.name,
          agent: r.agent,
          options: r.chosen,
          use_for: r.scenes,
          description: cut(r.intro, 400),
          used: calls.length,
          finished_rate: ended.length
            ? Math.round(
                (ended.filter((c) => c.result === "done").length /
                  ended.length) *
                  100,
              )
            : null,
          avg_score: scored.length
            ? Math.round(
                scored.reduce((x, c) => x + (c.score ?? 0), 0) / scored.length,
              )
            : null,
          avg_minutes: ended.length
            ? Math.round(
                ended.reduce(
                  (x, c) => x + ((c.endedAt ?? 0) - c.startedAt),
                  0,
                ) /
                  ended.length /
                  60_000,
              )
            : null,
        };
      }),
      rule_sets: project
        ? listRules(project).map((r) => ({
            code: r.code,
            title: r.title,
            requires: r.requires,
          }))
        : [],
      pools: e.sched.pools(),
      locks: e.sched.locks(),
      runners: e.store.settings.runners.map((r) => r.name),
      tiers: { ceiling: m.ceiling, all: TIERS },
    },
  };
}

function roleNew(e: Engine, a: Record<string, unknown>): Out {
  const like = str(a.like) ? e.d.roles.get(str(a.like)) : undefined;
  if (str(a.like) && !like)
    return fail("E_ROLE", `No role ${str(a.like)}.`, {
      roles: e.d.roles.view().roles.map((r) => r.code),
    });
  const agent = AGENT_IDS.find((x) => x === a.agent) ?? like?.agent;
  if (!agent)
    return fail("E_ARG", "agent is required (or like).", { agents: AGENT_IDS });
  const options = Object.fromEntries(
    Object.entries(rec(a.options)).filter(
      (x): x is [string, string] => typeof x[1] === "string",
    ),
  );
  try {
    const role = e.d.roles.save(
      {
        name: str(a.name) || `${like?.name ?? "Helper"} (${agent})`,
        agent,
        chosen:
          like && agent === like.agent
            ? { ...like.chosen, ...options }
            : options,
        scenes: strs(a.use_for).length ? strs(a.use_for) : (like?.scenes ?? []),
        intro: str(a.description) || like?.intro || "",
      },
      "agent",
    );
    return { ok: { role: role.code, agent: role.agent, options: role.chosen } };
  } catch (err) {
    return fail(
      "E_ARG",
      `Could not create the role: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

async function start(
  e: Engine,
  m: Manager,
  a: Record<string, unknown>,
): Promise<Out> {
  const label = (str(a.label) || "").replace(/\s+/g, "-").slice(0, 60);
  if (label) {
    const have = e.store.jobs.find(
      (j) => j.manager === m.id && j.label === label && j.life !== "closed",
    );
    if (have)
      return {
        ok: {
          ...startView(e, have),
          note: "A job with this label is already open; this is it. Use jobs__send to give it more work.",
        },
      };
  }
  let task = str(a.task);
  const file = str(a.task_file);
  if (!task && file) {
    try {
      task = fs
        .readFileSync(
          path.resolve(e.d.projectPath(m.projectId) ?? process.cwd(), file),
          "utf8",
        )
        .slice(0, 100_000)
        .trim();
    } catch {
      return fail("E_ARG", `Cannot read task_file ${file}.`);
    }
  }
  if (!task) return fail("E_ARG", "task (or task_file) is required.");
  // 存盘读回时超过这么长的整张活单不认：一张在跑的活单重启后会从清单里消失，工作区还锁着
  if (task.length > TASK_MAX)
    return fail(
      "E_ARG",
      `task is too long (${task.length} characters, the limit is ${TASK_MAX}). Put the long material in a file in the project and point to it, or shorten the task.`,
    );
  const role = e.d.roles.get(str(a.role));
  if (!role)
    return fail(
      "E_ROLE",
      `role must be the code of an existing role. See jobs__catalog, or design one with jobs__role_new.`,
      { roles: e.d.roles.view().roles.map((r) => r.code) },
    );
  const perms = readPerms(rec(a.permissions));
  if (!covers(m.ceiling, perms.tier))
    return fail(
      "E_PERMISSION_CEILING",
      `permissions.tier ${perms.tier} is above your ceiling ${m.ceiling}. The owner sets the ceiling in Deskmate settings.`,
    );
  if (perms.push && m.ceiling !== "full")
    return fail(
      "E_PERMISSION_CEILING",
      "push needs the owner to give you the full ceiling.",
    );
  const project = e.d.projectPath(m.projectId);
  if (!project)
    return fail(
      "E_WORKSPACE",
      "The project of this manager connection is gone.",
    );
  const ruleCodes = strs(a.rule_sets, 20, 64);
  const sets = listRules(project).filter((r) => ruleCodes.includes(r.code));
  const missing = ruleCodes.filter((c) => !sets.some((r) => r.code === c));
  if (missing.length)
    return fail("E_ARG", `Unknown rule set(s): ${missing.join(", ")}.`, {
      available: listRules(project).map((r) => r.code),
    });
  const clash = conflicts(perms, sets);
  if (clash.length)
    return fail(
      "E_RULE_CONFLICT",
      "Rule sets and permissions disagree; change the fields or the rule sets.",
      clash,
    );
  const resources = readResources(rec(a.resources));
  const unknownPool = e.sched.unknownPool(resources);
  if (unknownPool)
    return fail("E_POOL_UNKNOWN", `No pool ${unknownPool}.`, {
      pools: e.store.settings.pools.map((p) => p.name),
    });
  const blocked = e.health.blocked(role.agent);
  if (blocked)
    return fail(
      "E_AGENT_UNAVAILABLE",
      `${role.agent} is unavailable: ${blocked.reason}.`,
      {
        reason: blocked.reason,
        ...(blocked.retryAfterS ? { retry_after_s: blocked.retryAfterS } : {}),
        detail: blocked.detail,
      },
    );
  if (e.store.jobs.filter((j) => j.life === "queued").length >= 100)
    return fail("E_QUEUE_FULL", "Too many jobs are queued.");
  const limits: Limits = {
    softS: num(rec(a.limits).soft_s, 60, 24 * 3600, e.store.settings.softS),
    graceS: num(rec(a.limits).grace_s, 15, 3600, e.store.settings.graceS),
    minWorkS: num(rec(a.limits).min_work_s, 0, 12 * 3600, 0),
  };
  const acceptance = readAcceptance(rec(a.acceptance));
  const now = Date.now();
  const id = e.newId();
  const job: Job = {
    id,
    label: label || `${role.code}-${id.slice(2, 6)}`,
    manager: m.id,
    projectId: m.projectId,
    role: role.code,
    agent: role.agent,
    title: cut(task, 80),
    task,
    charter: readCharter(rec(a.charter), task),
    perms,
    limits,
    ...(acceptance ? { acceptance } : {}),
    ...(resources ? { resources } : {}),
    cleanup: strs(a.cleanup, 20, 4000),
    ruleSets: sets.map((s) => s.code),
    ...(sets.length
      ? {
          rulesText: sets
            .map((s) => `## ${s.title}\n${s.body}`)
            .join("\n\n")
            .slice(0, 50_000),
        }
      : {}),
    ...(str(a.trial) ? { trial: str(a.trial).slice(0, 64) } : {}),
    ...(a.workspace === "shared" ? { shared: true } : {}),
    priority: num(a.priority, -100, 100, 0),
    sessions: [],
    life: "idle",
    turn: 0,
    createdAt: now,
    updatedAt: now,
    workedMs: 0,
    asks: [],
    leases: [],
    violations: [],
    tells: 0,
    autoLeft: acceptance?.autoContinue ?? 0,
    nudges: 0,
    services: [],
  };
  e.store.jobs.push(job);
  e.touch(job);
  // 任务书由开第一轮的那一步自己带：这里只说「开始」
  const got = await e.begin(job, "");
  if (got.startsWith("failed"))
    return fail("E_WORKSPACE", got.slice(8), { job: job.id });
  return {
    ok: {
      ...startView(e, job),
      note: "It works in the background. You will learn what needs you from events (the `watch` monitor or jobs__wait); do not poll, and do not redo its work.",
    },
  };
}

function startView(e: Engine, job: Job) {
  return {
    job: job.id,
    label: job.label,
    state: job.life,
    ...(job.queuedFor ? { queued_for: job.queuedFor } : {}),
    ...(job.workspace
      ? {
          workspace: {
            path: job.workspace.dir,
            branch: job.workspace.branch,
            base: job.workspace.base,
          },
        }
      : {}),
    leases: job.leases,
    session: currentSession(job) || undefined,
    last_seq: e.store.lastSeq,
  };
}
