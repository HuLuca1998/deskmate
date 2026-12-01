import type { FrameStats } from "../../contract/checks.ts";

/** 自查用：界面量完的帧耗时打成一行 FRAMES（docs/rules/08-motion.md §2） */
export class DiagService {
  private readonly log: (line: string) => void;

  constructor(log: (line: string) => void) {
    this.log = log;
  }

  reportFrames(stats: FrameStats): void {
    this.log(`FRAMES ${JSON.stringify(stats)}`);
  }
}
