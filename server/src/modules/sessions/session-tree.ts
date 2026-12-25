import type { StoredSession } from "../../chat/store.ts";
import type { ChatEvent } from "../../contract/chat/events.ts";

/** 会话服务用的两个小判断（纯函数）：一轮收没收尾、一个对话名下有哪些下级 */

/** 最后一轮开了还没收尾（从后往前找，先碰到 turnStart） */
export function openTurn(events: readonly ChatEvent[]): boolean {
  for (let i = events.length - 1; i >= 0; i--) {
    const type = events[i]?.type;
    if (type === "turnEnd") return false;
    if (type === "turnStart") return true;
  }
  return false;
}

/** 一个对话名下的全部下级，最深的在前（删、收的时候从叶子往上） */
export function descendants(
  all: readonly StoredSession[],
  id: string,
): StoredSession[] {
  const out: StoredSession[] = [];
  const walk = (parent: string, depth: number) => {
    if (depth > 32) return;
    for (const s of all)
      if (s.parent === parent) {
        walk(s.id, depth + 1);
        out.push(s);
      }
  };
  walk(id, 0);
  return out;
}
