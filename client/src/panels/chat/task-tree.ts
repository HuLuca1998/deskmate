import type { TaskNode } from "../../../../server/src/contract/chat/tree.ts";

/**
 * 任务面板的纯逻辑（adr-026 §3.11）：是否值得占位展示、需要立刻留意的节点提取、节点状态徽标判定。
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

export interface AttentionItem {
  node: TaskNode;
  badge: "waiting" | "failed" | "exhausted" | "stopped";
  depth: number;
}

const PRIORITY: Record<AttentionItem["badge"], number> = {
  waiting: 0,
  failed: 1,
  exhausted: 2,
  stopped: 3,
};

/**
 * 等决策、出错、达上限、被停的下级，不管在第几层都提到最上面（adr-026 §3.11）。
 * 已归档的不算眼下需要留意；验收角色不混进异常提醒（除非它自己报错）。
 */
export function attentionNodes(root: TaskNode): AttentionItem[] {
  const out: AttentionItem[] = [];
  const walk = (n: TaskNode, depth: number) => {
    if (depth > 0 && !n.archived) {
      const b = nodeBadge(n);
      if (b === "waiting" || b === "failed" || b === "exhausted" || b === "stopped") {
        if (!n.reviewer || b === "failed") out.push({ node: n, badge: b, depth });
      }
    }
    for (const c of n.children) walk(c, depth + 1);
  };
  walk(root, 0);
  return out.sort((a, b) => PRIORITY[a.badge] - PRIORITY[b.badge] || a.depth - b.depth);
}

/** 单个节点自己的计划进度 */
export function nodePlanProgress(node: TaskNode): { done: number; total: number } {
  let done = 0;
  for (const e of node.plan) if (e.status === "completed") done += 1;
  return { done, total: node.plan.length };
}
