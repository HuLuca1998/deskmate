import { AGENTS } from "../../chat/agents/index.ts";
import { capChosen } from "../../chat/dispatch/access.ts";
import { taskEnvelope } from "../../chat/dispatch/text.ts";
import { activeIn, rootOf } from "../../chat/dispatch/tree.ts";
import type { StoredSession } from "../../chat/store.ts";
import type { RoleService } from "../roles/service.ts";
import type { Reply } from "./dispatch-roles.ts";
import {
  openSpace,
  type Spaces,
  spaceBrief,
  spaceOf,
} from "./dispatch-space.ts";
import type { SessionService } from "./service.ts";

/** 派一个下级（agents__start，adr-026 §3.3）：核角色和上限、开工作区、建对话、把任务书发给它 */

const text = (v: unknown) => (typeof v === "string" ? v : undefined);

/** 信封上认这个对话的短记号 */
export const markOf = (s: StoredSession) => s.mark ?? s.id.slice(0, 8);

/** 上级有自己的工作区（还在）：回那个目录，下级共用它；上级就在项目目录里：什么都不带 */
function sharedWith(
  sessions: SessionService,
  lead: string,
): { cwd: string } | Record<string, never> {
  return sessions.raw(lead)?.cwd ? { cwd: sessions.cwdOf(lead) } : {};
}

export interface StartCtx {
  sessions: SessionService;
  roles: RoleService;
  spaces: Spaces | undefined;
  maxActive: number;
  canDelegate(id: string): boolean;
  /** 正在起、还没建出对话的下级有几个（按任务树的根记） */
  starting: Map<string, number>;
}

export async function startHelper(
  c: StartCtx,
  me: string,
  a: Record<string, unknown>,
): Promise<Reply> {
  const lead = c.sessions.raw(me);
  if (!lead) return { error: "Your session is gone." };
  const task = text(a.task)?.trim();
  const role = c.roles.get(text(a.role) ?? "");
  if (!role) {
    const codes = c.roles.view().roles.map((r) => r.code);
    return {
      error: `role must be the code of an existing role (${codes.join(", ") || "none yet"}). See agents__roles, or create one for this task with agents__role_new.`,
    };
  }
  if (!task) return { error: "task is required." };
  if (!c.canDelegate(me))
    return { error: "You are at the deepest level and cannot delegate." };
  const root = rootOf(c.sessions, me);
  // 正在起的也算数：检查和真正建出下级之间隔着几次等待（开工作区、查 agent 装没装），
  // agent 一轮里并行发十个 start 是常事，不占名额的话十个都能过检查
  const pending = c.starting.get(root) ?? 0;
  if (activeIn(c.sessions, root) + pending >= c.maxActive)
    return {
      error:
        "Too many helpers are working in this task tree. Wait for some to finish before starting more.",
    };
  c.starting.set(root, pending + 1);
  let space: { cwd: string; branch: string } | undefined;
  try {
    const step = text(a.step)?.trim().slice(0, 300);
    space =
      a.workspace === "own"
        ? await openSpace(c.spaces, c.sessions, me, role.code)
        : undefined;
    if (a.workspace === "own" && !space)
      return {
        error:
          "Could not create a separate workspace (is the project a git repository with at least one commit?). Start the helper without workspace, or fix that first.",
      };
    // 下级的权限模式不能比上级现在的档高（角色是 agent 自己能建的）。压的是它实际会用的那一份：
    // 主人给这家设的默认值、被角色里写的盖掉之后的——角色不写模式时，默认值里的模式一样要压
    const chosen = capChosen(
      { ...c.sessions.defaultChosen(role.agent), ...role.chosen },
      c.sessions.access(me),
      AGENTS[role.agent].access,
      AGENTS[role.agent].modeFor,
    );
    const meta = await c.sessions.create(lead.projectId, role.agent, {
      parent: me,
      role: role.code,
      chosen,
      ...(step ? { step } : {}),
      // 「共用」是和上级共用：上级在自己的工作区里干活时，下级也要在那里（adr-031 §5「子 agent 跟着走」），
      // 不然它落在项目的主检出，上下级互相看不到对方的改动。不带分支：这个目录不是它的，归档时不收
      ...(space ?? sharedWith(c.sessions, me)),
    });
    const child = c.sessions.raw(meta.id);
    if (!child) throw new Error("gone");
    c.roles.began({
      id: child.id,
      role: role.code,
      agent: role.agent,
      chosen,
      parent: me,
    });
    // 标题用任务书的开头：不然会取到第一句话，那是 Deskmate 的信封
    await c.sessions.update(child.id, {
      title: task.replace(/\s+/g, " ").slice(0, 80),
    });
    const brief = space ? task + spaceBrief(space.branch) : task;
    c.sessions.send(child.id, taskEnvelope(markOf(child), me, brief), {
      from: me,
    });
    space = undefined;
    return {
      ok: {
        id: child.id,
        state: "working",
        ...spaceOf(child),
        note: "It works in the background. You will be notified when it finishes or needs a decision; do not poll and do not redo its work.",
      },
    };
  } catch (err) {
    // 没建成（那家 agent 没装之类）：换成 agent 看得懂的一句，不把内部的错误码抛给它
    const why = err instanceof Error ? err.message : String(err);
    return {
      error: /agentMissing/.test(why)
        ? `Could not start the helper: the agent of role "${role.code}" (${role.agent}) is not installed on this machine. Pick a role that uses another agent.`
        : "Could not start the helper.",
    };
  } finally {
    // 名额先还：下面收工作区那一步可能抛（上级在这中间被删了，查不到它在哪干活），抛了名额也不能留着占
    const left = (c.starting.get(root) ?? 1) - 1;
    if (left > 0) c.starting.set(root, left);
    else c.starting.delete(root);
    // 刚开的工作区没人用上（没建成）：收掉，不然目录和分支留在那里，哪个清单里都没有它
    if (space) {
      const unused = space;
      try {
        void c.spaces
          ?.drop(c.sessions.cwdOf(me), unused.cwd, unused.branch)
          .catch(() => undefined);
      } catch {
        /* 上级已经不在了：工作区留在磁盘上 */
      }
    }
  }
}
