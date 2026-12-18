import type { Engine, Stopping } from "./engine.ts";
import { currentSession, isLive, type Job } from "./model.ts";
import * as sys from "./sys.ts";
import { cancelText, envelope, minutes, softText } from "./text.ts";

/** 停一路（adr-036 §8.2、§8.3）：软时限插话收尾、温和地停、硬停（取消、杀这一轮起的进程、跑收尾命令、等收尾） */

export async function soft(e: Engine, job: Job): Promise<void> {
  if (!isLive(job.life) || job.life === "wrapping") return;
  job.life = "wrapping";
  e.touch(job);
  e.emit(job, "deadline_soft", "carry", [
    `WRAPPING`,
    `soft limit reached, ${job.limits.graceS}s to wrap up`,
  ]);
  const worked = minutes(Date.now() - (job.turnStartedAt ?? Date.now()));
  await e.deliver(
    job,
    envelope(job, "time", softText(job, worked, job.limits.graceS)),
  );
}

/** 温和地停：给收尾时间，到点硬停（jobs__cancel 默认） */
export async function graceful(e: Engine, job: Job): Promise<void> {
  if (!isLive(job.life)) return;
  job.life = "wrapping";
  e.disarm(job.id);
  const x = setTimeout(
    () => void hardStop(e, job, "cancelled", "cancelled by the manager"),
    job.limits.graceS * 1000,
  );
  x.unref?.();
  e.timers.set(job.id, [x]);
  e.touch(job);
  await e.deliver(
    job,
    envelope(job, "directive", cancelText(job, job.limits.graceS)),
  );
}

/**
 * 硬停（§8.3）：取消这一轮 → 撤掉挂着的请求 → 杀它这一轮起的进程 → 跑收尾命令 → 等这一轮收尾。
 * 现场清单和租约在 turn.ts 收尾时出；这里回收尾之后的活单。
 */
export async function hardStop(
  e: Engine,
  job: Job,
  outcome: Stopping["outcome"],
  reason: string,
): Promise<void> {
  if (!isLive(job.life) || e.stopping.has(job.id)) {
    const st = e.stopping.get(job.id);
    if (st) await new Promise<void>((r) => st.done.push(r));
    return;
  }
  let stepsDone = () => {};
  const st: Stopping = {
    outcome,
    reason,
    processes: [],
    cleanup: [],
    done: [],
    steps: new Promise<void>((r) => {
      stepsDone = r;
    }),
  };
  e.stopping.set(job.id, st);
  e.disarm(job.id);
  const s = currentSession(job);
  const ended = new Promise<void>((r) => st.done.push(r));
  e.settleAsks(job, "cancelled");
  // 先收它这一轮起的进程，再取消这一轮：取消后有的 agent 自己收、有的不收（codex 实测两种都见过）
  const pid = e.d.sessions.pidOf(s);
  if (pid)
    st.processes.push(
      ...(await sys.killNew(pid, job.turnStartedAt ?? Date.now())),
    );
  await e.d.sessions.cancel(s).catch(() => undefined);
  const dir =
    job.workspace?.dir ?? e.d.projectPath(job.projectId) ?? process.cwd();
  for (const cmd of job.cleanup) {
    const r = await sys.runShell(dir, cmd, 60_000);
    st.cleanup.push({ cmd, exit: r.exit });
  }
  stepsDone();
  // 那一轮通常立刻以 cancelled 收尾；进程卡住不回的，到点自己收
  const late = setTimeout(() => e.lateEnd?.(s, "cancelled"), e.t.stopWaitMs);
  late.unref?.();
  await ended;
  clearTimeout(late);
}
