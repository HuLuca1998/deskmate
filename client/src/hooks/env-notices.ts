import type { JobView } from "../../../server/src/contract/environment.ts";

/**
 * 「环境」里装、更新的结果要告诉主人（2026-12-04 主人反馈「点击更新后没有任何变化，
 * 告知我更新成功还是失败，更新是否在进行」）：比较前后两份任务表，算出该提示的变化。
 * 纯函数，测得到；弹提示的那一层在 use-env-notices.ts。
 */

export type JobNotice =
  | { kind: "running"; job: JobView }
  | { kind: "done"; job: JobView }
  | { kind: "failed"; job: JobView; detail: string }
  | { kind: "cancelled"; job: JobView };

const ACTIVE: readonly JobView["state"][] = ["queued", "running"];
const isActive = (j: JobView | undefined) => j !== undefined && ACTIVE.includes(j.state);

/** 输出的最后一行非空的字（失败时没有 error 就拿它说明） */
export function lastLine(log: string): string {
  const lines = log.split(/[\r\n]+/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]?.trim();
    if (line) return line;
  }
  return "";
}

/**
 * prev 为 undefined（刚打开、第一次取到）时不提示：那时看到的结束了的任务是以前的。
 * 新出现的进行中任务提示「正在…」；从进行中变成结束（或一出现就已经结束）提示结果。
 */
export function jobNotices(prev: readonly JobView[] | undefined, next: readonly JobView[]): JobNotice[] {
  if (!prev) return [];
  const before = new Map(prev.map((j) => [j.id, j]));
  const out: JobNotice[] = [];
  for (const job of next) {
    const was = before.get(job.id);
    if (isActive(job)) {
      if (!was) out.push({ kind: "running", job });
      continue;
    }
    if (was && !isActive(was)) continue;
    if (job.state === "done") out.push({ kind: "done", job });
    else if (job.state === "failed") out.push({ kind: "failed", job, detail: job.error ?? lastLine(job.log) });
    else if (job.error === "dependency") out.push({ kind: "failed", job, detail: "dependency" });
    else out.push({ kind: "cancelled", job });
  }
  return out;
}

/**
 * 每种提示怎么弹（2026-12-14 主人反馈「提示吐司遮挡且无法关闭」）：进行中不用 sonner 的 loading——
 * 那种没有关闭键、也永不自己走，任务卡住就一直挂着。改成普通提示 + 转圈图标、不自己走、能点叉；
 * 结束时同一个 id 换成结果，要把时长和图标显式还原（sonner 更新是在旧的上面合并，不写就沿用「不走」和转圈）。
 */
export interface NoticeStyle {
  type: "default" | "success" | "error";
  spinner: boolean;
  duration: number;
}

export function noticeStyle(kind: JobNotice["kind"]): NoticeStyle {
  if (kind === "running") return { type: "default", spinner: true, duration: Number.POSITIVE_INFINITY };
  if (kind === "done") return { type: "success", spinner: false, duration: 4000 };
  if (kind === "failed") return { type: "error", spinner: false, duration: 10_000 };
  return { type: "default", spinner: false, duration: 4000 };
}
