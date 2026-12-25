import path from "node:path";
import type { Engine, JobDeps } from "./engine.ts";
import type { Job } from "./model.ts";
import * as sys from "./sys.ts";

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

/** 权限档换成这家的模式取值；这家没有那一档就退一档 */
function modeFor(job: Job, of: JobDeps["modeFor"]): string | undefined {
  const tiers = ["full", "auto", "edit", "ask"] as const;
  for (const t of tiers.slice(tiers.indexOf(job.perms.tier))) {
    const m = of?.(job.agent, t);
    if (m) return m;
  }
  return undefined;
}
