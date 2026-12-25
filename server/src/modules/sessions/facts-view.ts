import { randomUUID } from "node:crypto";
import { childrenOf } from "../../chat/dispatch/tree.ts";
import type { ChatEvent } from "../../contract/chat/events.ts";
import {
  type ChatFacts,
  type Fact,
  type FactLane,
  factsOf,
  readCursor,
} from "../../contract/chat/facts.ts";
import type { SessionService } from "./service.ts";

/** 重启后盘上读回来的条数可能和之前不一样（坏行丢掉）：换了编号就让页面整份重取 */
const EPOCH = randomUUID();
const MAX_DEPTH = 6;

/** 这个对话和它派出去的整棵，从自己起往下 */
export function treeBelow(sessions: SessionService, id: string): string[] {
  const out: string[] = [];
  const walk = (at: string, depth: number) => {
    out.push(at);
    if (depth >= MAX_DEPTH) return;
    for (const c of childrenOf(sessions, at).sort(
      (a, b) => a.createdAt - b.createdAt,
    ))
      walk(c.id, depth + 1);
  };
  walk(id, 0);
  return out;
}

/** 给插件视图的事件摘要（adr-037 §7）；没有这个对话照取对话的接口那样报错 */
export function chatFacts(
  sessions: SessionService,
  id: string,
  since?: { epoch?: unknown; cursor?: unknown },
): ChatFacts {
  const cursor = since?.epoch === EPOCH ? readCursor(since.cursor) : {};
  const read = treeBelow(sessions, id).map((s) => sessions.get(s));
  // 有一条线的记录变短了（不该有）：对不上，整份重来
  const full =
    cursor[id] === undefined ||
    read.some((r) => (cursor[r.meta.id] ?? 0) > r.events.length);
  const facts: Fact[] = [];
  const next: Record<string, number> = {};
  const lanes = read.map(({ meta, events }): FactLane => {
    facts.push(...factsOf(meta.id, events, full ? 0 : (cursor[meta.id] ?? 0)));
    next[meta.id] = events.length;
    const ended =
      meta.job && meta.job !== "working" ? lastStop(events) : undefined;
    return {
      session: meta.id,
      ...(meta.id !== id && meta.parent ? { parent: meta.parent } : {}),
      title: meta.title,
      agent: meta.agent,
      ...(meta.role ? { role: meta.role } : {}),
      ...(meta.cwd ? { cwd: meta.cwd } : {}),
      startedAt: meta.createdAt,
      ...(meta.id !== id && meta.job ? { job: meta.job } : {}),
      ...(ended === undefined ? {} : { endedAt: ended }),
    };
  });
  facts.sort((a, b) => a.t - b.t);
  return { epoch: EPOCH, lanes, facts, cursor: next, full };
}

const lastStop = (events: readonly ChatEvent[]) =>
  events.findLast((e) => e.type === "turnEnd")?.t ?? events.at(-1)?.t;
