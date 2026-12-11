import { T } from "../../chat/dispatch/tools.ts";
import type { RoleService } from "../roles/service.ts";

/** 派活工具的回答：ok 给 agent 看结果，error 是一句它看得懂的话 */
export type Reply = { ok: Record<string, unknown> } | { error: string };

const text = (v: unknown) => (typeof v === "string" ? v : undefined);

/**
 * 派活工具里和角色有关的三个（adr-026 §3.9）：列出角色、按任务现建一个、给收完的下级打分。
 * 不是这三个回 undefined，由派遣服务接着分发
 */
export function roleTool(
  roles: RoleService,
  me: string,
  name: string,
  a: Record<string, unknown>,
): Reply | undefined {
  switch (name) {
    case T.roles: {
      const { roles: all, stats } = roles.view();
      return {
        ok: {
          roles: all.map((r) => ({
            role: r.code,
            name: r.name,
            agent: r.agent,
            use_for: r.scenes,
            calls: stats[r.code]?.calls ?? 0,
            average_score: stats[r.code]?.average,
          })),
        },
      };
    }
    case T.roleNew:
      try {
        const role = roles.save(
          {
            name: a.name,
            agent: a.agent,
            scenes: a.use_for,
            intro: a.description,
            chosen: a.options,
          },
          "agent",
        );
        return { ok: { role: role.code } };
      } catch {
        // 接口那一层的错误只有词条的键，agent 看不懂：换成一句说得清的
        return {
          error:
            "Could not create the role: name (up to 100 characters) and agent (see agents__list) are required.",
        };
      }
    case T.rate: {
      const done = roles.rate(text(a.id) ?? "", me, {
        score: a.score,
        dims: a.dimensions,
        taskType: a.task_type,
        reason: a.reason,
      });
      return done
        ? { ok: { rated: done.id, score: done.score } }
        : {
            error:
              "Could not rate: id must be a helper you started, and each score an integer from 0 to 100 (give dimensions, or score).",
          };
    }
  }
  return undefined;
}
