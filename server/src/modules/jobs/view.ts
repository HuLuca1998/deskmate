import type { JobView } from "../../contract/jobs.ts";
import { currentSession, isLive, type Job, type Lease } from "./model.ts";

/** 活单给界面和管理者看的样子、分到的编号写成的环境变量（adr-036 §5、§11） */

/** 给界面和管理者的一行状态 */
export function jobView(job: Job): JobView {
  const ws = job.workspace;
  const now = Date.now();
  return {
    id: job.id,
    label: job.label,
    manager: job.manager,
    projectId: job.projectId,
    role: job.role,
    agent: job.agent,
    title: job.title,
    life: job.life,
    ...(job.outcome ? { outcome: job.outcome } : {}),
    ...(job.reason ? { reason: job.reason.slice(0, 500) } : {}),
    turn: job.turn,
    session: currentSession(job),
    sessions: job.sessions,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    ...(job.turnStartedAt ? { turnStartedAt: job.turnStartedAt } : {}),
    ...(job.lastActivityAt ? { lastActivityAt: job.lastActivityAt } : {}),
    workedMs:
      job.workedMs +
      (isLive(job.life) && job.turnStartedAt ? now - job.turnStartedAt : 0),
    ...(job.queuedFor ? { queuedFor: job.queuedFor } : {}),
    ...(ws
      ? {
          workspace: {
            dir: ws.dir,
            ...(ws.branch ? { branch: ws.branch } : {}),
          },
        }
      : {}),
    tier: job.perms.tier,
    asks: job.asks.slice(-20),
    ...(job.report ? { summary: job.report.summary.slice(0, 2000) } : {}),
    rated: job.rating !== undefined,
    ...(job.trial ? { trial: job.trial } : {}),
  };
}

export function leaseEnv(job: Job): Record<string, string> {
  const env: Record<string, string> = {};
  for (const l of job.leases as Lease[])
    if (l.kind === "numbered" && l.value)
      env[`DESKMATE_RES_${l.name.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`] =
        l.value;
  return env;
}
