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

/** 被温和取消、正在收尾的活单（按引擎记） */
const winding = new WeakMap<Engine, Set<string>>();
const windingOf = (e: Engine): Set<string> => {
  let set = winding.get(e);
  if (!set) {
    set = new Set();
    winding.set(e, set);
  }
  return set;
};
export const isWinding = (e: Engine, job: Job): boolean =>
  winding.get(e)?.has(job.id) === true;

/**
 * 被温和取消的那一轮自己收了尾（交了报告、结束了这一轮）：照取消来收。
 * 不这样的话，带了最短工作时长或自动返工的活单会被送回去接着干到原来的时限，
 * 而管理者已经收到「已告诉它收尾」。回 undefined：这一轮不是被温和取消的
 */
export function takeWinding(e: Engine, job: Job): Stopping | undefined {
  if (!windingOf(e).delete(job.id)) return undefined;
  return {
    outcome: "cancelled",
    reason: "cancelled by the manager; it wrapped up within the grace time",
    processes: [],
    cleanup: [],
    done: [],
  };
}

/** 这一路收完了（正常收尾、最小收尾都算）：温和取消的记号不留到下一轮 */
export const dropWinding = (e: Engine, job: Job): void => {
  winding.get(e)?.delete(job.id);
};

/**
 * 还在起（开工作区、起 agent 进程，没有会话可停）：等它起好再停。
 * 管理者的 jobs__cancel、主人在界面里的停和关都走这里——以前只有前者等：主人这时点「马上停」，
 * 调用一直挂到这路活自己做完；点「收尾后停」，会另开出一个会话，先起的那个带着任务没人管地跑下去
 */
export async function started(job: Job): Promise<void> {
  for (let i = 0; job.life === "starting" && i < 600; i++)
    await new Promise((r) => setTimeout(r, 100));
}

/**
 * 温和地停：给收尾时间，到点硬停（jobs__cancel 默认）。回它这时在哪：
 * - wrapping：告诉它收尾了，到点硬停；
 * - verifying：这一轮已经结束、验收在跑，没有一轮可停——只记下来，验收不过也不再送回去返工；
 *   （以前照样改成收尾、插话：验收期间会话不忙，这句话当场另开出一轮，收尾的记号又留到下一轮，把它错记成已取消）
 * - none：没有在跑的
 */
export async function graceful(
  e: Engine,
  job: Job,
): Promise<"wrapping" | "verifying" | "none"> {
  await started(job);
  if (!isLive(job.life)) return "none";
  if (job.life === "verifying") {
    windingOf(e).add(job.id);
    return "verifying";
  }
  windingOf(e).add(job.id);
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
  return "wrapping";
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
  await started(job);
  if (!isLive(job.life) || e.stopping.has(job.id)) {
    const st = e.stopping.get(job.id);
    if (st) await new Promise<void>((r) => st.done.push(r));
    return;
  }
  windingOf(e).delete(job.id);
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
