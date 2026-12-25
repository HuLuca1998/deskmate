import type { EventHub } from "../../http/events-hub.ts";
import type { JsonFile } from "../../store/json-file.ts";
import type { ProjectService } from "../projects/service.ts";
import type { SessionService } from "../sessions/service.ts";
import { type GoalDeps, GoalService } from "./service.ts";

/** 把目标服务接到对话上（两处装配共用）：怎么认主对话、怎么往里发一轮话；跑检查和取指纹由装配给 */
export function createGoals(o: {
  file: JsonFile;
  events: EventHub;
  sessions: () => SessionService;
  projects: () => ProjectService;
  run: GoalDeps["run"];
  fingerprint: GoalDeps["fingerprint"];
  review?: GoalDeps["review"];
}): GoalService {
  return new GoalService({
    file: o.file,
    events: o.events,
    run: o.run,
    fingerprint: o.fingerprint,
    ...(o.review ? { review: o.review } : {}),
    session(id) {
      const s = o.sessions().raw(id);
      if (!s) return undefined;
      try {
        return {
          root: s.parent === undefined,
          mark: s.mark ?? s.id.slice(0, 8),
          // 对话真正干活的目录：默认开工作区的项目里是它自己的 worktree，不是项目的主检出。
          // 在主检出里跑检查、取指纹，看的是没动过的旧代码：修好了判不过，或者一直「没有进展」
          cwd: o.sessions().cwdOf(id),
        };
      } catch {
        return undefined;
      }
    },
    send(id, text) {
      try {
        o.sessions().send(id, text, {});
        return true;
      } catch {
        // 正好又在跑一轮：这次不发，它那一轮结束会再来检查
        return false;
      }
    },
  });
}
