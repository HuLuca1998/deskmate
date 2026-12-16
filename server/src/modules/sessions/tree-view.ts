import { lastReply } from "../../chat/dispatch/text.ts";
import { childrenOf, rootOf } from "../../chat/dispatch/tree.ts";
import type { TaskNode } from "../../contract/chat/tree.ts";
import { CONSULT } from "./dispatch-consult.ts";
import type { SessionService } from "./service.ts";

/**
 * 任务面板要的那棵树（adr-026 §3.11）：给哪个对话的 id 都回它所在的整棵（从主对话起）；没有这个对话照取对话的接口那样报错。
 * 每个节点的计划取它记录里最近一条计划事件。
 */
export function taskTree(sessions: SessionService, id: string): TaskNode {
  return nodeOf(sessions, rootOf(sessions, id), 0);
}

function nodeOf(sessions: SessionService, id: string, depth: number): TaskNode {
  const { meta, events } = sessions.get(id);
  const s = sessions.raw(id);
  const latest = lastReply(events).trim().slice(0, 600);
  return {
    id,
    agent: meta.agent,
    title: meta.title,
    status: meta.status,
    ...(meta.role ? { role: meta.role } : {}),
    ...(meta.job ? { job: meta.job } : {}),
    ...(meta.step ? { step: meta.step } : {}),
    ...(meta.role === CONSULT ? { reviewer: true } : {}),
    ...(meta.archivedAt === undefined ? {} : { archived: true }),
    ...(s?.branch ? { branch: s.branch } : {}),
    ...(s?.createdAt ? { startedAt: s.createdAt } : {}),
    updatedAt: meta.updatedAt,
    ...(meta.usage ? { usage: meta.usage } : {}),
    plan: events.findLast((e) => e.type === "plan")?.entries ?? [],
    ...(latest ? { latest } : {}),
    children:
      depth >= 6
        ? []
        : childrenOf(sessions, id)
            .sort((a, b) => a.createdAt - b.createdAt)
            .map((c) => nodeOf(sessions, c.id, depth + 1)),
  };
}
