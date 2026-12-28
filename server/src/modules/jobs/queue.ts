import type { Engine } from "./engine.ts";
import type { Job } from "./model.ts";

/**
 * 等着发给一路活单的话（adr-036 §4.4、§11，2026-12-28 补记）：名额满时排着的、插不进这一轮的、
 * 还在起和验收时来的。放在活单的存盘里（Job.pending）：以前只在内存，app 重启后排着的那几路再也不自己开始，
 * 管理者答过的提问存盘说答过了、agent 却没收到。
 */

/** 一路最多排这么多句（和 model.ts 读回时认的条数一致）；再多的丢最早的 */
export const PENDING_MAX = 100;

/** 排一句话；first 是插到最前面（打断后的新方向、没发出去放回来的） */
export function push(e: Engine, job: Job, text: string, first = false): void {
  const list = job.pending ?? [];
  job.pending = first
    ? [text, ...list].slice(0, PENDING_MAX)
    : [...list, text].slice(-PENDING_MAX);
  e.store.saveJobs();
}

/** 取出下一句；没有回 undefined */
export function take(e: Engine, job: Job): string | undefined {
  const next = job.pending?.shift();
  if (job.pending?.length === 0) delete job.pending;
  if (next !== undefined) e.store.saveJobs();
  return next;
}

/** 排着的都不发了（被取消、关单） */
export function clear(e: Engine, job: Job): void {
  if (!job.pending) return;
  delete job.pending;
  e.store.saveJobs();
}

/** 排不下去了（没有话可发）：回到空着并叫醒管理者——这一路不会自己开始，只捎带的事件管理者看不到 */
export function dequeue(e: Engine, job: Job, why: string): void {
  job.life = "idle";
  delete job.queuedFor;
  e.touch(job);
  e.emit(job, "turn_ended", "wake", [
    "DEQUEUED",
    why,
    "send it again with jobs__send",
  ]);
}

/** 排着的按优先级、先来后到放行（名额放出来、负载降下来、这家恢复了都调一次） */
export function pump(e: Engine): void {
  const queued = e.store.jobs
    .filter((j) => j.life === "queued")
    .sort((a, b) => b.priority - a.priority || a.createdAt - b.createdAt);
  for (const job of queued) {
    // 这一趟里已经被别处开了、停了的不再动
    if (job.life !== "queued") continue;
    // 没有话可发：第一轮还没开过的照样开（任务书由 begin 带），开过的没什么可发的了
    if (!job.pending?.length && job.turn > 0) {
      dequeue(e, job, "nothing was left to send");
      continue;
    }
    const g = e.sched.grant(job);
    if (!g.ok || e.health.blocked(job.agent)) {
      if (!g.ok) job.queuedFor = g.waiting;
      // 卡在全局的名额、负载上：后面的也不用试了
      if (!g.ok && g.waiting.some((w) => /^(slots|load|memory)/.test(w))) break;
      continue;
    }
    void e.begin(job, take(e, job) ?? "");
  }
}

/** 回到空着之后：排着的话接着发（验收期间排进来的） */
export function resume(e: Engine, job: Job): void {
  if (job.life !== "idle") return;
  const next = take(e, job);
  if (next !== undefined) void e.begin(job, next);
}
