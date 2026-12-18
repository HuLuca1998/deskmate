import type { StoredSession } from "../store.ts";

/** 对话树上的几样查找（adr-026 §3.1）：谁是谁的下级、在第几层、根是谁、一棵树里还有几个在干活。都是纯的 */

export interface SessionLookup {
  raw(id: string): StoredSession | undefined;
  all(): StoredSession[];
}

export const childrenOf = (s: SessionLookup, id: string): StoredSession[] =>
  s.all().filter((x) => x.parent === id);

/** 主对话是第 0 层 */
export function depthOf(s: SessionLookup, id: string): number {
  let n = 0;
  for (let at = s.raw(id); at?.parent && n < 100; at = s.raw(at.parent)) n++;
  return n;
}

export function rootOf(s: SessionLookup, id: string): string {
  let at = id;
  for (let i = 0; i < 100; i++) {
    const parent = s.raw(at)?.parent;
    if (!parent) break;
    at = parent;
  }
  return at;
}

/** 一棵树里还在干活的下级有几个 */
export function activeIn(s: SessionLookup, root: string): number {
  let n = 0;
  const walk = (id: string) => {
    for (const c of childrenOf(s, id)) {
      if (c.job === "working") n++;
      walk(c.id);
    }
  };
  walk(root);
  return n;
}
