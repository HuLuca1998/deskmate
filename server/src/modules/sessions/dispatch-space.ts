import { randomUUID } from "node:crypto";
import type { StoredSession } from "../../chat/store.ts";
import type { SessionService } from "./service.ts";

/**
 * 下级的独立工作区（adr-026 §3.3、§3.10）：派活时要了就给它单独开一个，归档时收。
 * 怎么开、怎么收由装配给（现在是 git worktree，workspace/helper-worktree.ts）：派遣这一层不认识 git。
 */

export interface Spaces {
  /** 从 repo 开一个：key 是这一路活的短编号。开不出来回 undefined */
  add(
    repo: string,
    key: string,
  ): Promise<{ dir: string; branch: string } | undefined>;
  /** 收一个：没东西才清掉，回结果（removed / dirty / unmerged / gone / failed） */
  drop(repo: string, dir: string, branch: string): Promise<string>;
}

/** 给 me 要派的下级开一个工作区：从 me 现在干活的目录开 */
export async function openSpace(
  spaces: Spaces | undefined,
  sessions: SessionService,
  me: string,
  role: string,
): Promise<{ cwd: string; branch: string } | undefined> {
  const got = await spaces?.add(
    sessions.cwdOf(me),
    `${role}-${randomUUID().slice(0, 8)}`,
  );
  return got ? { cwd: got.dir, branch: got.branch } : undefined;
}

/** 给上级看的：这个下级在哪干的活 */
export const spaceOf = (s: StoredSession) =>
  s.cwd && s.branch ? { workspace: { dir: s.cwd, branch: s.branch } } : {};

/** 任务书末尾加的一段：告诉下级它在自己的工作区里 */
export const spaceBrief = (branch: string) =>
  `\n\nYou are working in your own separate git worktree on branch \`${branch}\`, created from your lead's current state. Other helpers cannot see your changes. Commit your work on this branch when it is ready and say so in your report; do not switch branches and do not push.`;

const WORDS: Record<string, string> = {
  removed: "its separate workspace had nothing left in it and was removed",
  dirty: "its separate workspace was kept because it has uncommitted changes",
  unmerged:
    "its separate workspace was kept because its branch has commits that are not merged back",
  failed: "its separate workspace could not be checked and was kept",
};

/** 这个对话归档了：收它的工作区，结果记在它的对话里 */
export async function closeSpace(
  spaces: Spaces | undefined,
  sessions: SessionService,
  id: string,
): Promise<void> {
  const s = sessions.raw(id);
  if (!spaces || !s?.cwd || !s.branch || !s.parent) return;
  const got = await spaces
    .drop(sessions.cwdOf(s.parent), s.cwd, s.branch)
    .catch(() => "failed");
  const words = WORDS[got];
  if (!words) return;
  const kept = got === "removed" ? "" : ` (${s.cwd}, branch ${s.branch})`;
  sessions.note(id, {
    t: Date.now(),
    type: "notice",
    text: `Deskmate: this conversation was archived; ${words}${kept}.`,
  });
}
