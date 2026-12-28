import path from "node:path";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import type { Engine, JobDeps } from "./engine.ts";
import type { Job } from "./model.ts";
import * as sys from "./sys.ts";
import { cut } from "./text.ts";

/** 活单的第一轮放行时才开工作区、建会话（adr-036 §9.2）：排着的不占进程和磁盘 */

/** 开工作区、建会话、挂上权限模式，然后放进调度（可能先排队） */
export async function openJob(
  e: Engine,
  job: Job,
): Promise<string | undefined> {
  const project = e.d.projectPath(job.projectId);
  if (!project) return "project is gone";
  if (!job.shared) {
    if (!(await sys.isRepo(project)))
      return "the project is not a git repository; use workspace=shared";
    const key = `${job.label.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 30)}-${job.id.slice(2, 8)}`;
    const root =
      e.d.worktrees ?? path.join(path.dirname(project), ".deskmate-jobs");
    const dir = path.join(root, key);
    const branch = `deskmate/job-${key}`;
    const base = await sys.addWorktree(project, dir, branch);
    if (!base)
      return "could not create a git worktree (does the project have at least one commit?)";
    await sys.lockWorktree(
      project,
      dir,
      `deskmate job ${job.label} (${job.id}) is open`,
    );
    job.workspace = { dir, branch, base, own: true };
  } else {
    job.workspace = {
      dir: project,
      own: false,
      ...(await sys.headOf(project).then((b) => (b ? { base: b } : {}))),
    };
  }
  const role = e.d.roles.get(job.role);
  const mode = modeFor(job, e.d.modeFor);
  const chosen = { ...role?.chosen, ...(mode ? { mode } : {}) };
  const meta = await e.d.sessions.create(job.projectId, job.agent, {
    manager: job.manager,
    jobId: job.id,
    role: job.role,
    chosen,
    ...(job.workspace.own
      ? { cwd: job.workspace.dir, branch: job.workspace.branch }
      : {}),
  });
  job.sessions = [meta.id];
  await e.d.sessions.update(meta.id, { title: job.title });
  e.d.roles.began({
    id: meta.id,
    role: job.role,
    agent: job.agent,
    chosen,
    parent: `manager:${job.manager}`,
  });
  return undefined;
}

/** 往对话里发话时抛的是不是「正好又忙了」（被下级的通知叫醒）：只有这一种可以排到这一轮结束再发 */
export const isBusy = (err: unknown): boolean =>
  err instanceof ApiError && err.def === ERRORS.chatBusy;

/**
 * 这一轮没开成（往对话里发话时出了别的错，最常见是主人把这一路的对话删了）：退回空着、记成失败并写明原因、
 * 放掉这一轮拿的东西、叫醒管理者。以前不管什么错都当成「正好又忙了」把话排起来：活单停在「在跑」，
 * 时限到了再发、再排，永远等一个不存在的对话
 */
export function failStart(e: Engine, job: Job, err: unknown): string {
  const why =
    err instanceof ApiError && err.def === ERRORS.chatSessionNotFound
      ? "its Deskmate conversation no longer exists (the owner deleted it); close this job and start a new one"
      : `could not start the turn: ${err instanceof Error ? err.message : String(err)}`;
  e.disarm(job.id);
  job.leases = job.leases.filter((l) => l.when === "job");
  job.turn -= 1;
  job.life = "idle";
  job.outcome = "failed";
  job.reason = cut(why, 400);
  e.touch(job);
  e.emit(job, "turn_ended", "wake", ["TURN_ENDED failed", cut(why, 200)]);
  e.pump();
  return `failed: ${why}`;
}

/** 权限档换成这家的模式取值；这家没有那一档就退一档 */
function modeFor(job: Job, of: JobDeps["modeFor"]): string | undefined {
  const tiers = ["full", "auto", "edit", "ask"] as const;
  for (const t of tiers.slice(tiers.indexOf(job.perms.tier))) {
    const m = of?.(job.agent, t);
    if (m) return m;
  }
  return undefined;
}
