import { randomUUID } from "node:crypto";
import type { ToolPatch } from "../contract/chat/events.ts";

/**
 * 替主人压缩上下文的判断（adr-019 补记 2026-12-24）：自己不会按主人的线压的那家（agy），该不该在下一句话前先压。
 * 只看数，不碰连接；发 `/compact`、排插话在 live.ts。
 */

/** 两家都认的压缩命令 */
export const COMPACT = "/compact";

export const isCompact = (text: string) => text.trim() === COMPACT;

/**
 * 记着上一次压缩：agy 压完不报用量，存着的还是压之前的数，不记的话下一句又压一次；
 * 压完还在线上的，也不能每句都压——等它又长了线的四分之一再压
 */
export class CompactGate {
  /** 上次压的时候是哪条线；floor 是压完之后 agent 第一次报的用量，还没报就没有 */
  private last: { line: number | undefined; floor?: number } | undefined;

  /** 压过了（没压成也算，不然每句都重试一遍） */
  done(line: number | undefined): void {
    this.last = { line };
  }

  /** agent 报了新用量 */
  used(used: number, line: number | undefined): void {
    if (!this.last) return;
    if (line === undefined || used < line) this.last = undefined;
    else this.last.floor ??= used;
  }

  /** 该不该先压 */
  due(used: number | undefined, line: number | undefined): boolean {
    if (used === undefined || line === undefined || used < line) return false;
    if (!this.last) return true;
    const { floor } = this.last;
    // 压完还没报过用量：手里的数是旧的，不作数
    if (floor === undefined) return false;
    return this.last.line !== line || used >= floor + line / 4;
  }
}

/** 这家压缩时自己不出卡的，补的那一张 */
export function compactCard(
  put: (tool: ToolPatch) => void,
): (status: "in_progress" | "completed" | "failed") => void {
  const tool = {
    id: `compact-${randomUUID()}`,
    title: "Compact conversation",
    kind: "think" as const,
  };
  return (status) => put({ ...tool, status });
}
