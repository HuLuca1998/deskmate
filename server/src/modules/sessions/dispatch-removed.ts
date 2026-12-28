import type { Outbox } from "../../chat/dispatch/outbox.ts";
import type { StoredSession } from "../../chat/store.ts";
import type { RoleService } from "../roles/service.ts";
import { CONSULT } from "./dispatch-consult.ts";
import type { Spaces } from "./dispatch-space.ts";
import type { SessionService } from "./service.ts";

/** 派遣里两件「收拾残局」的事：主人删了带下级的对话、app 重启后还标着在干活的下级 */

/**
 * 主人删掉一个带着下级的对话（或移除它所在的项目）：下级不能接着跑、接着花 token。
 * 这里把它们停下、把各处按对话记着的东西清掉，并收它们的独立工作区——干净的删掉，
 * 有没提交的改动、没合回去的提交的留在磁盘上（和归档时一个口径，不丢主人的东西）。
 * 调用时记录都还在；回的 Promise 完了，工作区才算收完。
 */
export function removeHelpers(o: {
  id: string;
  /** 名下的全部下级，最深的在前 */
  below: readonly StoredSession[];
  sessions: SessionService;
  spaces: Spaces | undefined;
  /** 停掉一个下级和它名下的全部（标成被停、结掉调用记录、取消这一轮） */
  stop(child: string): void;
  /** 清掉派遣这一层按对话记着的（没投的通知、空转看护） */
  forget(id: string): void;
}): Promise<void> {
  for (const s of o.below) if (s.parent === o.id) o.stop(s.id);
  for (const s of [...o.below, { id: o.id }]) o.forget(s.id);
  // 工作区是从上级干活的目录开出来的：趁记录还在，先把「从哪开的」读出来
  // 读不出来的（上级的项目已经查不到了）跳过这一个：工作区留在磁盘上，不能因为它让整次删除半途而废
  const repoOf = (parent: string): string | undefined => {
    try {
      return o.sessions.cwdOf(parent);
    } catch {
      return undefined;
    }
  };
  const jobs = o.below.flatMap((s) => {
    const repo = s.parent && s.cwd && s.branch ? repoOf(s.parent) : undefined;
    return repo && s.cwd && s.branch
      ? [{ repo, dir: s.cwd, branch: s.branch }]
      : [];
  });
  const spaces = o.spaces;
  if (!spaces || jobs.length === 0) return Promise.resolve();
  return (async () => {
    for (const j of jobs)
      await spaces.drop(j.repo, j.dir, j.branch).catch(() => "failed");
  })();
}

/**
 * app 重启后：进程都没了。还标着在干活的下级，它那一轮已经断了：记成出错并告诉上级；
 * 等上级答的请求答不回去了，丢掉，下级记录里那几张卡记成失效（不然永远是待答）。
 * 没投出去的「交活」通知留着，等上级下次结束一轮时投。
 * 目标的验收角色不是上级派的（「正在等它回话」只在内存里，干完本来也不通知上级、不留在任务树上）：
 * 凭存盘里的角色认出它，记成失败并归档就完了——照普通下级收的话，主对话会被一条「下级失败」多叫醒一轮
 */
export function recoverHelpers(
  sessions: SessionService,
  roles: RoleService,
  outbox: Outbox,
): void {
  outbox.drop((n) => n.kind !== "finished");
  for (const s of sessions.all()) {
    if (!s.parent || s.job !== "working") continue;
    sessions.mark(s.id, { job: "failed" });
    sessions.expireAsks(s.id);
    if (s.role === CONSULT) {
      void sessions.update(s.id, { archived: true }).catch(() => undefined);
      continue;
    }
    roles.ended(s.id, "failed", s.usage?.used);
    if (sessions.raw(s.parent))
      outbox.add({
        to: s.parent,
        from: s.id,
        kind: "finished",
        body: {
          result: "failed",
          report: "Interrupted: Deskmate was restarted while it was working.",
        },
      });
  }
}
