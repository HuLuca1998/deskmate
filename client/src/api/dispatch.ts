import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import { type Goal, readGoal } from "../../../server/src/contract/chat/goal.ts";
import { type RolesView, readRolesView } from "../../../server/src/contract/chat/roles.ts";
import { readTaskNode, type TaskNode } from "../../../server/src/contract/chat/tree.ts";
import { request, understood } from "../lib/http.ts";

/** 派子 agent 那一套在界面这一侧的接口（adr-026）：角色和评分、主对话的目标、任务树 */

export const rolesOf = (raw: unknown): RolesView => understood(readRolesView(raw));
/** 接口回 { goal }：没有目标是 null */
export const goalOf = (raw: unknown): Goal | null => readGoal((raw as { goal?: unknown } | null)?.goal) ?? null;

export const listRoles = async () => rolesOf(await request(ROUTES.rolesList));

export interface RoleDraft {
  /** 带 code 是改（没有这个 code 就按它建），不带是新建 */
  code?: string;
  /** 新建时带上：代码撞了已有的角色就被拒绝，不会把那个角色盖掉 */
  create?: true;
  name: string;
  agent: string;
  /** 这家 agent 的配置项 id → 值（模型、思考深度、权限模式……） */
  chosen?: Record<string, string>;
  scenes?: string[];
  intro?: string;
}
export const saveRole = async (draft: RoleDraft) => rolesOf(await request(ROUTES.rolesSave, { body: draft }));
export const deleteRole = async (code: string) => rolesOf(await request(ROUTES.rolesDelete, { body: { code } }));
/** 主人给某一次调用另打一个分（0–100 的整数），不盖掉上级 agent 打的 */
export const rateCall = async (id: string, score: number) =>
  rolesOf(await request(ROUTES.rolesUpdateCall, { body: { id, score } }));

export const getGoal = async (session: string) => goalOf(await request(ROUTES.goalsGet, { query: { session } }));

export interface GoalDraft {
  session: string;
  objective: string;
  /** 完成标准：只写字的要 agent 举证；带 command 的由 Deskmate 自己在项目里跑 */
  criteria?: (string | { text: string; command?: string })[];
  maxTurns?: number;
  maxMinutes?: number;
}
export const saveGoal = async (draft: GoalDraft) => goalOf(await request(ROUTES.goalsSave, { body: draft }));
export type GoalAction = "pause" | "resume" | "accept" | "reject" | "clear";
/** reject 可以带一句话，原样发给主 agent */
export const updateGoal = async (session: string, action: GoalAction, note?: string) =>
  goalOf(await request(ROUTES.goalsUpdate, { body: { session, action, ...(note ? { note } : {}) } }));

/** 这个对话所在的整棵任务树；读不懂回 null */
export const getTaskTree = async (id: string): Promise<TaskNode | null> =>
  readTaskNode(await request(ROUTES.sessionsGetTree, { query: { id } })) ?? null;

/**
 * 整棵任务树停下（product.md 第 159 条）：id 这个对话名下在干的下级都停掉、标成被停，它自己这一轮也停；
 * 回停了几个下级
 */
export const stopTaskTree = async (id: string): Promise<number> => {
  const r = (await request(ROUTES.sessionsStopTree, { body: { id } })) as { stopped?: unknown } | null;
  return Array.isArray(r?.stopped) ? r.stopped.length : 0;
};
