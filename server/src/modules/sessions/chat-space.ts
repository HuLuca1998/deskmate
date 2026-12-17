import type { StoredSession } from "../../chat/store.ts";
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
 * 项目不是 git 仓库、主人关了开关：什么都不回，照旧在项目目录里干
 */
export async function openChatSpace(
  spaces: ChatSpaces | undefined,
  project: { id: string; path: string; base?: string },
  id: string,
  wish: SpaceWish | undefined,
): Promise<{
  fields?: Pick<StoredSession, "cwd" | "branch" | "base">;
  notice?: string;
}> {
  if (!spaces || wish?.worktree === false) return {};
  const key = `${project.id}/${PREFIX}${id.slice(0, 8)}`;
  const got = await spaces
    .open(project.path, key, wish?.base ?? project.base)
    .catch(() => undefined);
  if (got === "not-repo") return {};
  if (!got)
    return {
      notice:
        "Deskmate: could not create a separate git worktree for this conversation (see the project's base branch); working directly in the project folder instead.",
    };
  return { fields: { cwd: got.dir, branch: got.branch, base: got.base } };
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
