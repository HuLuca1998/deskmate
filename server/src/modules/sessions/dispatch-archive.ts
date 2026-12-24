import { rateEnvelope } from "../../chat/dispatch/text.ts";
import { childrenOf } from "../../chat/dispatch/tree.ts";
import type { RoleService } from "../roles/service.ts";
import type { SessionService } from "./service.ts";

/**
 * 归档从主对话发起、往下递归（adr-026 §3.10，product.md 第 129 条）。一个对话要归档时，它名下的下级先收尾：
 * 1. 还在干的先停（连它们名下的）；
 * 2. 请这个对话给交了活还没打分的下级补评分：发一轮话，等它结束，最多等 waitMs；没评完再请一次。评不了也照常往下走，
 *    没评的在统计里就是「未评分」；
 * 3. 下级逐个归档。每个下级归档时自己再走这一套，所以每一层由派它的那个 agent 来评。
 * 这时这个对话的进程还开着（归档关进程是在这之后）。
 */
export async function archiveTree(
  id: string,
  d: {
    sessions: SessionService;
    roles: RoleService;
    stop(child: string): void;
    /** 发一轮话并等它结束或到点 */
    ask(who: string, words: string): Promise<void>;
    waitMs: number;
  },
): Promise<void> {
  const kids = childrenOf(d.sessions, id);
  if (kids.length === 0) return;
  for (const c of kids) if (c.job === "working") d.stop(c.id);
  const me = d.sessions.raw(id);
  // 真 codex 实测：有时只回一句话不调打分工具。没评完再请一次，说明上一次没算数；还不评就算了
  for (let round = 0; me && round < 2; round++) {
    const unrated = d.roles.unrated(id);
    if (unrated.length === 0) break;
    await d.ask(
      id,
      rateEnvelope(
        me.mark ?? id.slice(0, 8),
        unrated.map((c) => ({
          id: c.id,
          role: c.role,
          ...(c.result ? { result: c.result } : {}),
        })),
        round > 0,
      ),
    );
  }
  for (const c of childrenOf(d.sessions, id))
    if (c.archivedAt === undefined) {
      await d.sessions.update(c.id, { archived: true }).catch(() => undefined);
      d.sessions.sweptWith(c.id, id);
    }
}
