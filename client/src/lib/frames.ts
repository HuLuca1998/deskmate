import type { FrameStats } from "../../../server/src/contract/ipc.ts";

/**
 * 量帧（docs/rules/08-motion.md §2）：动画期间每一帧记下间隔，结束时交给主进程打成
 * `FRAMES {...}` 一行。判定看 slowFrames 是否为 0（没有一帧超过中位数的 1.5 倍）。
 */
export class FrameMeter {
  private readonly label: string;
  private readonly start: number;
  private readonly deltas: number[] = [];
  private last: number | undefined;
  private waited = 0;

  /** start：用户动作（或调用）那一刻 */
  constructor(label: string, start: number) {
    this.label = label;
    this.start = start;
  }

  /**
   * 每一帧调一次。第一帧之前那段是「等了多久才开始动」（docs/rules/08-motion.md §2 要另外量），
   * 不算成帧间隔，单独记进 waitMs。
   */
  tick(now: number): void {
    // rAF 给的是这一帧开始的时刻，可能比动作那一刻还早一点：那就是没等
    if (this.last === undefined) this.waited = Math.max(0, now - this.start);
    else this.deltas.push(now - this.last);
    this.last = now;
  }

  finish(): FrameStats {
    return frameStats(this.label, this.deltas, this.waited);
  }
}

/** 一串帧间隔的统计，纯函数，测试直接喂数 */
export function frameStats(
  label: string,
  deltas: readonly number[],
  waitMs = 0,
): FrameStats {
  const sorted = [...deltas].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const round = (n: number) => Number(n.toFixed(1));
  return {
    label,
    frames: deltas.length,
    medianMs: round(median),
    maxMs: round(sorted.at(-1) ?? 0),
    slowFrames: deltas.filter((d) => d > median * 1.5).length,
    waitMs: round(waitMs),
  };
}
