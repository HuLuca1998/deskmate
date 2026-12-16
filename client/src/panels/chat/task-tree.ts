import type { TaskNode } from "../../../../server/src/contract/chat/tree.ts";

/**
 * 任务总览的纯逻辑（adr-026 §3.11、2026-12-15 补记）：是否值得占位展示、节点状态徽标判定、进程行平铺与运行时长。
 */

/** 没派过下级也没报过计划的对话，任务面板不占地方 */
export function hasTaskOverview(tree: TaskNode | null | undefined): tree is TaskNode {
  // 只有自己的计划时，对话里的计划卡（跑着时钉在输入框上）已经讲了，不再出第三处（找茬 C14）
  return Boolean(tree && tree.children.length > 0);
}

export type NodeBadge = "waiting" | "working" | "done" | "failed" | "exhausted" | "stopped";

/** 一个下级节点的主状态徽标：正在等上级答复优先显露，其次看这一路活的结果（job）或连接出错 */
export function nodeBadge(node: TaskNode): NodeBadge {
  if (node.status === "waiting") return "waiting";
  if (node.job === "failed" || node.status === "error") return "failed";
  if (node.job === "exhausted") return "exhausted";
  if (node.job === "stopped") return "stopped";
  if (node.job === "done") return "done";
  return "working";
}

// ---- 任务监视面板（adr-026 2026-12-15 补记）----

export type TaskRow = { node: TaskNode; depth: number };

/** 把整棵树平铺成进程行（主对话在最前，按层序），验收角色不列入 */
export function flattenTasks(node: TaskNode, depth: number, out: TaskRow[]): void {
  if (!node.reviewer) out.push({ node, depth });
  for (const c of node.children) flattenTasks(c, depth + 1, out);
}

/** 还在跑或等答复的算「进行中」；做完、出错、被停、达上限、归档的算「已完成」 */
export function isActiveTask(n: TaskNode): boolean {
  if (n.archived) return false;
  const b = nodeBadge(n);
  return b === "waiting" || b === "working";
}

/** 运行时长：结束减开始，秒内给秒、小时内给分、再长给时分；没开始时间回 undefined */
export function formatRuntime(startedAt: number | undefined, end: number): string | undefined {
  if (!startedAt) return undefined;
  const s = Math.max(0, Math.floor((end - startedAt) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** 一个进程跑了多久：还在跑的算到现在，停下的算到它最后一次动静为止 */
export const nodeRuntime = (n: TaskNode, now: number): string | undefined =>
  formatRuntime(n.startedAt, isActiveTask(n) ? now : (n.updatedAt ?? now));
