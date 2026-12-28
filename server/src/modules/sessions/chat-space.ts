import fs from "node:fs";
import type { StoredSession } from "../../chat/store.ts";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import type { KeptSpace, SpaceReport } from "../../contract/chat/views.ts";
import type { ChatSpaces } from "./service-core.ts";

/**
 * 主对话自己的工作区（adr-031 §4）：建对话时开（ACP 建会话那一刻就定了工作目录，不能等第一条消息）；
 * 第一条消息以后按消息给分支换个看得懂的名字。会话这一层不认识 git，怎么开交给 ChatSpaces。
 */

/** 新对话要不要工作区、从哪个分支开（新对话下拉里选的）；不给就是默认：开，从项目的基础分支 */
export interface SpaceWish {
  worktree?: boolean;
  base?: string;
}

const PREFIX = "chat-";

/**
 * 给新主对话开：回要并进存盘的几项（cwd、branch、base），开不出来回一句给对话的说明。
 * 项目不是 git 仓库、主人关了开关：什么都不回，照旧在项目目录里干。
 * 说明里的原因是怎么开的那一层给的（open 抛的 Error 的 message，git 的报错在里面）：是什么就说什么。
 * 以前固定一句「see the project's base branch」，分支被占、目录建不了也把主人引去看基础分支
 */
export async function openChatSpace(
  spaces: ChatSpaces | undefined,
  project: { id: string; path: string; base?: string; worktree?: boolean },
  id: string,
  wish: SpaceWish | undefined,
): Promise<{
  fields?: Pick<StoredSession, "cwd" | "branch" | "base">;
  notice?: string;
  /** 开不出来的原因（一行英文）；那一层没给就没有 */
  reason?: string;
}> {
  // 这一次的选择优先，没说就照项目的设置（默认开）
  if (!spaces || (wish?.worktree ?? project.worktree) === false) return {};
  const key = `${project.id}/${PREFIX}${id.slice(0, 8)}`;
  const tried = await spaces
    .open(project.path, key, wish?.base ?? project.base)
    .then(
      (got) => ({ got, reason: undefined }),
      (err: unknown) => ({ got: undefined, reason: reasonOf(err) }),
    );
  if (tried.got === "not-repo") return {};
  if (!tried.got)
    return {
      notice: `Deskmate: could not create a separate git worktree for this conversation${tried.reason ? ` (${tried.reason})` : ""}; working directly in the project folder instead.`,
      ...(tried.reason ? { reason: tried.reason } : {}),
    };
  const { dir, branch, base } = tried.got;
  return { fields: { cwd: dir, branch, base } };
}

/** 那一层抛的原因收成一行、不太长：要拼进对话里的一句话 */
function reasonOf(err: unknown): string | undefined {
  const text = err instanceof Error ? err.message : "";
  return text.replace(/\s+/g, " ").trim().slice(0, 300) || undefined;
}

/**
 * 第一条消息以后：分支还是开出来时的编号名（deskmate/chat-xxxxxxxx），就换成消息里几个英文词，
 * 后面留编号免得重名。换不了就算了，回 undefined
 */
export async function renameChatSpace(
  spaces: ChatSpaces | undefined,
  s: StoredSession,
  slug: string | undefined,
): Promise<string | undefined> {
  if (!spaces || !slug || s.parent || !s.cwd || !s.branch) return undefined;
  const tail = `${PREFIX}${s.id.slice(0, 8)}`;
  if (!s.branch.endsWith(`/${tail}`)) return undefined;
  const to = `${s.branch.slice(0, -tail.length)}${slug}-${s.id.slice(0, 4)}`;
  return spaces.rename(s.cwd, s.branch, to).catch(() => undefined);
}

/** 从第一条消息里取几个英文词当分支的短名；凑不出回 undefined（中文消息就留编号） */
export function slugOf(text: string): string | undefined {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((w) => w.length > 1)
    .slice(0, 5);
  const slug = words.join("-").slice(0, 40).replace(/-+$/, "");
  return slug.length >= 3 ? slug : undefined;
}

const KEPT: Record<string, string> = {
  dirty: "it has uncommitted changes",
  unmerged: "its branch has commits that are not in the base branch yet",
  failed: "it could not be checked",
};

/**
 * 主对话归档了（adr-031 §5）：工作区干净就删（目录和分支），不干净就留着，在对话里说明为什么、在哪。
 * quiet：启动时补清用，留着的不再重复说
 */
export async function closeChatSpace(
  spaces: ChatSpaces | undefined,
  s: StoredSession | undefined,
  repo: string,
  note: (text: string) => void,
  quiet = false,
): Promise<void> {
  if (!spaces || !s || s.parent || !s.cwd || !s.base) return;
  const r = await spaces
    .inspect(repo, s.cwd, s.base, true, s.branch)
    .catch((): SpaceReport => ({ state: "failed", changes: [], commits: [] }));
  if (r.state === "gone") return;
  // 删的只能是开工作区时记下的那个分支（查的也是它）：工作区现在所在的分支可能是 agent 切过去的主人自己的分支
  const branch = s.branch ?? r.branch;
  if (r.state === "clean") {
    if (await spaces.remove(repo, s.cwd, branch, false))
      note(
        `Deskmate: this conversation was archived; its worktree had nothing left that is not in ${s.base} and was removed (branch ${branch}).`,
      );
    else if (!quiet)
      note(
        `Deskmate: this conversation was archived; its worktree could not be removed and was kept (${s.cwd}).`,
      );
    return;
  }
  if (quiet) return;
  note(
    `Deskmate: this conversation was archived; its worktree was kept because ${KEPT[r.state]} (${s.cwd}, branch ${branch}). Clean it up from the project's settings when you are done.`,
  );
}

/**
 * 取消归档以后再说话：工作区已经清掉了，就从同一个基础分支重新开一个（同一个目录名）。
 * 不是主对话、本来就没有工作区、目录还在：回 undefined。试过了但开不出来：回的东西里没有 fields
 */
export async function reopenChatSpace(
  spaces: ChatSpaces | undefined,
  project: { id: string; path: string },
  s: StoredSession,
): Promise<
  | {
      fields?: Pick<StoredSession, "cwd" | "branch" | "base">;
      notice?: string;
      reason?: string;
    }
  | undefined
> {
  if (!spaces || s.parent || !s.cwd || !s.base || fs.existsSync(s.cwd))
    return undefined;
  // 开不出来（fields 是空的）也回给调用方：它要在对话里说明，不能悄悄改在项目目录里干。
  // 明说要开（worktree: true）：这个对话本来就有自己的工作区，项目后来关了「新对话开独立工作区」只管新对话——
  // 以前把项目的开关也带了进去，关了开关的项目里老对话一重开就被当成「开不出来」，记着的工作区被抹掉
  return openChatSpace(spaces, { ...project, base: s.base }, s.id, {
    base: s.base,
    worktree: true,
  });
}

/**
 * 项目下「留着的工作区」（adr-031 §5）：工作区根下面的目录里，对话已经归档或删掉的那些。
 * 正在用的（对话没归档）不列；查不到基础分支的也列，状态是查不了（failed）
 */
export async function keptSpaces(
  spaces: ChatSpaces | undefined,
  sessions: readonly StoredSession[],
  project: { id: string; path: string; base?: string },
): Promise<KeptSpace[]> {
  if (!spaces) return [];
  const fallback = project.base ?? (await spaces.defaultBase(project.path));
  const fail = (): SpaceReport => ({
    state: "failed",
    changes: [],
    commits: [],
  });
  const dirs = spaces.dirs(project.id).flatMap((dir) => {
    const s = sessions.find((x) => x.cwd === dir && !x.parent);
    if (s && s.archivedAt === undefined) return [];
    // 没有基础分支可查的（对话删了没人记着，远端默认分支也查不到：项目的文件夹挪走了、仓库是分离 HEAD）
    // 照样列出来，标成查不了。以前直接不列，目录占着磁盘却没有入口
    return [{ dir, s, base: s?.base ?? fallback }];
  });
  // 远端只拉一次（第一个查的时候），其余的并行查本地
  const first = dirs.find((d) => d.base);
  if (first?.base)
    await spaces.inspect(project.path, first.dir, first.base).catch(fail);
  const rows = await Promise.all(
    dirs.map(async ({ dir, s, base }) => {
      const [r, size] = await Promise.all([
        base
          ? spaces
              .inspect(project.path, dir, base, false, s?.branch)
              .catch(fail)
          : fail(),
        spaces.size(dir).catch(() => undefined),
      ]);
      if (r.state === "gone") return undefined;
      const branch = r.branch ?? s?.branch;
      const row: KeptSpace = {
        dir,
        state: r.state,
        changes: r.changes,
        commits: r.commits,
        ...(branch ? { branch } : {}),
        ...(s ? { session: s.id, title: s.title } : {}),
        ...(size === undefined ? {} : { sizeKb: size }),
      };
      return row;
    }),
  );
  return rows.filter((r): r is KeptSpace => r !== undefined);
}

/**
 * 主人在「留着的工作区」里点了删除（已经看过会丢的文件和提交）：强删目录和分支。
 * 只认这个项目工作区根下面的目录（不替别处删东西），对话还在用的不删。
 * git 删不了的直接删目录；目录真删不掉就报错（err.chat.spaceNotRemoved），不装作删了
 */
export async function deleteKeptSpace(
  spaces: ChatSpaces | undefined,
  sessions: readonly StoredSession[],
  project: { id: string; path: string },
  dir: string,
): Promise<void> {
  // biome-ignore lint/complexity/useOptionalChain: 写成可选链 TypeScript 就不把后面的 spaces 收窄了
  if (!spaces || !spaces.dirs(project.id).includes(dir))
    throw new ApiError(ERRORS.invalid, { field: "dir" });
  const s = sessions.find((x) => x.cwd === dir && !x.parent);
  if (s && s.archivedAt === undefined)
    throw new ApiError(ERRORS.invalid, { field: "dir" });
  const fallback = await spaces.defaultBase(project.path);
  const r = await spaces
    .inspect(project.path, dir, s?.base ?? fallback ?? "main")
    .catch(() => undefined);
  const branch = r?.branch ?? s?.branch;
  if (await spaces.remove(project.path, dir, branch, true)) return;
  // git 那头删不了：仓库里已经没有这个工作区的登记（项目重新克隆过）、项目的文件夹挪走了。
  // 以前回的 false 没人看，接口照回成功和原清单，这一行永远删不掉。
  // 目录确实在这个项目的工作区根下面（上面查过），主人也看过会丢什么：直接删目录
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // 删不掉（没权限、被占着）：下面报错
  }
  if (fs.existsSync(dir))
    throw new ApiError(ERRORS.chatSpaceNotRemoved, { path: dir });
  // 目录没了，再让那一层把登记清掉、分支删掉。项目的文件夹不在时这一步做不了，不算删失败：
  // 登记留到下次开工作区之前清（那时会 prune），分支留在仓库里
  await spaces.remove(project.path, dir, branch, true);
}
