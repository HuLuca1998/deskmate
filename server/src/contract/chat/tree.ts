import { PLAN_STATUSES } from "./events.ts";
import { arr, bool, lit, num, obj, opt, type Shape, str } from "./shape.ts";
import { AGENT_IDS, JOB_STATES, SESSION_STATUSES } from "./views.ts";

/**
 * 任务面板的数据（adr-026 §3.11，product.md 第 128 条）：一个主对话和它派出去的每一层，
 * 每个节点带它最近报的计划。下级用 step 挂在上级计划的那一步下面。形状只在这里声明一遍，界面照它读。
 */

const planEntry = obj({ content: str(4000), status: lit(PLAN_STATUSES) });

export interface TaskNode {
  id: string;
  agent: (typeof AGENT_IDS)[number];
  title: string;
  /** 连没连着、在不在跑（和对话清单里的 status 同一个） */
  status: (typeof SESSION_STATUSES)[number];
  /** 派它时给的角色；主对话没有 */
  role?: string;
  /** 这一路活做得怎么样；主对话没有 */
  job?: (typeof JOB_STATES)[number];
  /** 它对应上级计划里的哪一步（上级派活时写的原话） */
  step?: string;
  /** 这是 Deskmate 请来验收目标的，不是 agent 派的 */
  reviewer?: boolean;
  archived?: boolean;
  /** 有自己的工作区：在哪个分支 */
  branch?: string;
  /** 会话开始的时间戳（毫秒）；前端据此算运行时间 */
  startedAt?: number;
  /** 最后一次动静的时间戳：已经停下的进程，运行时间算到这里为止，不跟着现在一直涨 */
  updatedAt?: number;
  /** 上下文用量 */
  usage?: { used: number; size: number };
  /** 它最近报的计划；没报过是空的 */
  plan: { content: string; status: (typeof PLAN_STATUSES)[number] }[];
  /** 它最后说的一段话的开头 */
  latest?: string;
  children: TaskNode[];
}

const flat = obj({
  id: str(64),
  agent: lit(AGENT_IDS),
  title: str(1000),
  status: lit(SESSION_STATUSES),
  role: opt(str(200)),
  job: opt(lit(JOB_STATES)),
  step: opt(str(300)),
  reviewer: opt(bool),
  archived: opt(bool),
  branch: opt(str(200)),
  startedAt: opt(num),
  updatedAt: opt(num),
  usage: opt(obj({ used: num, size: num })),
  plan: (v: unknown) => arr(planEntry, 500)(v) ?? [],
  latest: opt(str(600)),
});

/** 读一棵树：坏的节点连它下面的一起丢；最多 6 层（派遣最多 3 层，留余量） */
export const readTaskNode: Shape<TaskNode> = (raw) => node(raw, 0);

function node(raw: unknown, depth: number): TaskNode | undefined {
  const base = flat(raw);
  if (!base || depth > 6) return undefined;
  const kids = (raw as { children?: unknown }).children;
  const children: TaskNode[] = [];
  if (Array.isArray(kids))
    for (const k of kids.slice(0, 200)) {
      const got = node(k, depth + 1);
      if (got) children.push(got);
    }
  return { ...base, children };
}

export interface TaskProgress {
  /** 这一棵里所有节点报的计划步数：做完的、在做的、总数 */
  done: number;
  doing: number;
  total: number;
  /** 下级（不含主对话、不含验收角色）：在干的、做完的、出了问题的（出错、被停、跑到上限） */
  working: number;
  finished: number;
  troubled: number;
}

/** 整棵树的进度合计：给任务面板顶上那一行用 */
export function progressOf(root: TaskNode): TaskProgress {
  const p: TaskProgress = {
    done: 0,
    doing: 0,
    total: 0,
    working: 0,
    finished: 0,
    troubled: 0,
  };
  const walk = (n: TaskNode, top: boolean) => {
    if (n.reviewer) return;
    for (const e of n.plan) {
      p.total += 1;
      if (e.status === "completed") p.done += 1;
      else if (e.status === "in_progress") p.doing += 1;
    }
    if (!top) {
      if (n.job === "working") p.working += 1;
      else if (n.job === "done") p.finished += 1;
      else if (n.job !== undefined) p.troubled += 1;
    }
    for (const c of n.children) walk(c, false);
  };
  walk(root, true);
  return p;
}

/**
 * 把下级挂到上级计划的那一步下面：step 和某一步的字面一样（忽略首尾空白、大小写）就挂在那一步，
 * 对不上的（没写 step、上级后来改了计划）放在最后的「没挂上」里。回每一步对应的下级，顺序和计划一样
 */
export function placeChildren(n: TaskNode): {
  steps: TaskNode[][];
  loose: TaskNode[];
} {
  const norm = (s: string) => s.trim().toLowerCase();
  const steps: TaskNode[][] = n.plan.map(() => []);
  const loose: TaskNode[] = [];
  for (const c of n.children) {
    const at =
      c.step === undefined
        ? -1
        : n.plan.findIndex((e) => norm(e.content) === norm(c.step ?? ""));
    if (at >= 0) steps[at]?.push(c);
    else loose.push(c);
  }
  return { steps, loose };
}
